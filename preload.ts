const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appApi', {
  getStatus: () => ipcRenderer.invoke('app:get-status'),
  requestShutdown: () => ipcRenderer.invoke('app:request-shutdown'),
  getPromptResource: (payload) => ipcRenderer.invoke('prompt:get', payload),
  getDatabaseMeta: () => ipcRenderer.invoke('database:meta'),
  flushDatabase: (payload) => ipcRenderer.invoke('database:flush', payload),
  runDatabaseMaintenance: (payload) => ipcRenderer.invoke('database:maintenance', payload),
  selectDirectory: (payload) => ipcRenderer.invoke('app:select-directory', payload),
  selectFile: (payload) => ipcRenderer.invoke('app:select-file', payload),
  selectSaveFile: (payload) => ipcRenderer.invoke('app:select-save-file', payload),
  openPathInExplorer: (payload) => ipcRenderer.invoke('app:open-path-in-explorer', payload),
  openHelp: () => ipcRenderer.invoke('app:open-help'),
  openAgenticWorkspaceInExplorer: (payload) => ipcRenderer.invoke('agentic:open-workspace-in-explorer', payload),
  openAgenticWorkspaceInVSCode: (payload) => ipcRenderer.invoke('agentic:open-workspace-in-vscode', payload),
  resolveAgenticArtifact: (payload) => ipcRenderer.invoke('agentic:resolve-artifact', payload),
  openAgenticArtifact: (payload) => ipcRenderer.invoke('agentic:open-artifact', payload),
  revealAgenticArtifact: (payload) => ipcRenderer.invoke('agentic:reveal-artifact', payload),
  previewHtmlSnippet: (payload) => ipcRenderer.invoke('app:preview-html-snippet', payload),
  selectAgenticWorkspace: (payload) => ipcRenderer.invoke('agentic:select-workspace', payload),
  listAgenticWorkspaces: () => ipcRenderer.invoke('agentic:list-workspaces'),
  listAgenticSshTargets: () => ipcRenderer.invoke('agentic:list-ssh-targets'),
  refreshAgenticSshTargets: () => ipcRenderer.invoke('agentic:refresh-ssh-targets'),
  parseAgenticSshQuickConnect: (payload) => ipcRenderer.invoke('agentic:parse-ssh-quick-connect', payload),
  saveAgenticSshProfile: (payload) => ipcRenderer.invoke('agentic:save-ssh-profile', payload),
  deleteAgenticSshProfile: (payload) => ipcRenderer.invoke('agentic:delete-ssh-profile', payload),
  connectAgenticSshTarget: (payload) => ipcRenderer.invoke('agentic:connect-ssh-target', payload),
  cancelAgenticSshConnection: (payload) => ipcRenderer.invoke('agentic:cancel-ssh-connection', payload),
  respondAgenticSshAuthPrompt: (payload) => ipcRenderer.invoke('agentic:respond-ssh-auth-prompt', payload),
  trustAgenticSshHost: (payload) => ipcRenderer.invoke('agentic:trust-ssh-host', payload),
  listAgenticSshRemoteDirectory: (payload) => ipcRenderer.invoke('agentic:list-ssh-remote-directory', payload),
  openAgenticSshWorkspace: (payload) => ipcRenderer.invoke('agentic:open-ssh-workspace', payload),
  reconnectAgenticWorkspace: (payload) => ipcRenderer.invoke('agentic:reconnect-workspace', payload),
  disconnectAgenticWorkspace: (payload) => ipcRenderer.invoke('agentic:disconnect-workspace', payload),
  deleteAgenticSshWorkspace: (payload) => ipcRenderer.invoke('agentic:delete-ssh-workspace', payload),
  pinAgenticSshWorkspace: (payload) => ipcRenderer.invoke('agentic:pin-ssh-workspace', payload),
  getAgenticWorkspaceConnectionStatus: (payload) => ipcRenderer.invoke('agentic:get-workspace-connection-status', payload),
  getAgenticSshConnectionLog: (payload) => ipcRenderer.invoke('agentic:get-ssh-connection-log', payload),
  saveAgenticWorkspacePolicy: (payload) => ipcRenderer.invoke('agentic:save-workspace-policy', payload),
  getAgenticGitStatus: (payload) => ipcRenderer.invoke('agentic:git-status', payload),
  getAgenticGitDiff: (payload) => ipcRenderer.invoke('agentic:git-diff', payload),
  listAgenticGitWorktrees: (payload) => ipcRenderer.invoke('agentic:git-worktrees', payload),
  runAgenticGitAction: (payload) => ipcRenderer.invoke('agentic:git-action', payload),
  initAgenticGitRepository: (payload) => ipcRenderer.invoke('agentic:git-init', payload),
  getAgenticToolConfig: () => ipcRenderer.invoke('agentic:get-tool-config'),
  getAgenticMcpStatus: () => ipcRenderer.invoke('agentic:get-mcp-status'),
  listAgenticMcpInstallations: () => ipcRenderer.invoke('agentic:list-mcp-installations'),
  installAgenticMcpZip: (payload) => ipcRenderer.invoke('agentic:install-mcp-zip', payload),
  installAgenticMcpManifest: (payload) => ipcRenderer.invoke('agentic:install-mcp-manifest', payload),
  setAgenticMcpEnabled: (payload) => ipcRenderer.invoke('agentic:set-mcp-enabled', payload),
  saveAgenticMcpServer: (payload) => ipcRenderer.invoke('agentic:save-mcp-server', payload),
  setAgenticMcpServerEnabled: (payload) => ipcRenderer.invoke('agentic:set-mcp-server-enabled', payload),
  setAgenticMcpServerRagSearchEnabled: (payload) => ipcRenderer.invoke('agentic:set-mcp-server-rag-search-enabled', payload),
  removeAgenticMcpServer: (payload) => ipcRenderer.invoke('agentic:remove-mcp-server', payload),
  reloadAgenticMcp: () => ipcRenderer.invoke('agentic:reload-mcp'),
  testAgenticMcpServer: (payload) => ipcRenderer.invoke('agentic:test-mcp-server', payload),
  listAgenticApprovals: (payload) => ipcRenderer.invoke('agentic:list-approvals', payload),
  decideAgenticApproval: (payload) => ipcRenderer.invoke('agentic:decide-approval', payload),
  resumeAgenticRun: (payload) => ipcRenderer.invoke('agentic:resume-run', payload),
  listAgenticRuns: (payload) => ipcRenderer.invoke('agentic:list-runs', payload),
  getAgenticRun: (payload) => ipcRenderer.invoke('agentic:get-run', payload),
  startAgenticRun: (payload) => ipcRenderer.invoke('agentic:start-run', payload),
  cancelAgenticRun: (payload) => ipcRenderer.invoke('agentic:cancel-run', payload),
  listAgenticProcesses: (payload) => ipcRenderer.invoke('agentic:list-processes', payload),
  getAgenticProcess: (payload) => ipcRenderer.invoke('agentic:get-process', payload),
  killAgenticProcess: (payload) => ipcRenderer.invoke('agentic:kill-process', payload),
  listAgenticSkills: () => ipcRenderer.invoke('agentic:list-skills'),
  listAgenticSkillPacks: () => ipcRenderer.invoke('agentic:list-skill-packs'),
  installSuperpowersSkillPack: () => ipcRenderer.invoke('agentic:install-superpowers-skill-pack'),
  getAgenticSkill: (payload) => ipcRenderer.invoke('agentic:get-skill', payload),
  validateAgenticSkill: (payload) => ipcRenderer.invoke('agentic:validate-skill', payload),
  saveAgenticSkill: (payload) => ipcRenderer.invoke('agentic:save-skill', payload),
  importAgenticSkillFolder: (payload) => ipcRenderer.invoke('agentic:import-skill-folder', payload),
  deleteAgenticSkill: (payload) => ipcRenderer.invoke('agentic:delete-skill', payload),
  setAgenticSkillPinned: (payload) => ipcRenderer.invoke('agentic:set-skill-pinned', payload),
  listAgenticSkillFiles: (payload) => ipcRenderer.invoke('agentic:list-skill-files', payload),
  writeAgenticSkillFile: (payload) => ipcRenderer.invoke('agentic:write-skill-file', payload),
  removeAgenticSkillFile: (payload) => ipcRenderer.invoke('agentic:remove-skill-file', payload),
  setBuiltinAgenticSkillEnabled: (payload) => ipcRenderer.invoke('agentic:set-builtin-skill-enabled', payload),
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
  wikiListTreeChildren: (payload) => ipcRenderer.invoke('wiki:list-tree-children', payload),
  wikiGetDoc: (payload) => ipcRenderer.invoke('wiki:get-doc', payload),
  wikiCreateDoc: (payload) => ipcRenderer.invoke('wiki:create-doc', payload),
  wikiUpdateDoc: (payload) => ipcRenderer.invoke('wiki:update-doc', payload),
  wikiMoveDoc: (payload) => ipcRenderer.invoke('wiki:move-doc', payload),
  wikiMoveAndUpdateDoc: (payload) => ipcRenderer.invoke('wiki:move-and-update-doc', payload),
  wikiBulkMoveDocs: (payload) => ipcRenderer.invoke('wiki:bulk-move-docs', payload),
  wikiReorderDocs: (payload) => ipcRenderer.invoke('wiki:reorder-docs', payload),
  wikiDeleteDoc: (payload) => ipcRenderer.invoke('wiki:delete-doc', payload),
  wikiBulkDeleteDocs: (payload) => ipcRenderer.invoke('wiki:bulk-delete-docs', payload),
  wikiListFolders: (payload) => ipcRenderer.invoke('wiki:list-folders', payload),
  wikiCreateFolder: (payload) => ipcRenderer.invoke('wiki:create-folder', payload),
  wikiRenameFolder: (payload) => ipcRenderer.invoke('wiki:rename-folder', payload),
  wikiMoveFolder: (payload) => ipcRenderer.invoke('wiki:move-folder', payload),
  wikiReorderFolders: (payload) => ipcRenderer.invoke('wiki:reorder-folders', payload),
  wikiDeleteFolder: (payload) => ipcRenderer.invoke('wiki:delete-folder', payload),
  wikiAddRawSource: (payload) => ipcRenderer.invoke('wiki:add-raw-source', payload),
  wikiReplaceRawSource: (payload) => ipcRenderer.invoke('wiki:replace-raw-source', payload),
  wikiSuggestSplit: (payload) => ipcRenderer.invoke('wiki:suggest-split', payload),
  wikiMaterializeRawSource: (payload) => ipcRenderer.invoke('wiki:materialize-raw-source', payload),
  wikiCancelMaterialize: (payload) => ipcRenderer.invoke('wiki:cancel-materialize', payload),
  wikiDraftEditWithLlm: (payload) => ipcRenderer.invoke('wiki:draft-edit-with-llm', payload),
  wikiCreateChangeSet: (payload) => ipcRenderer.invoke('wiki:create-change-set', payload),
  wikiListChangeSets: (payload) => ipcRenderer.invoke('wiki:list-change-sets', payload),
  wikiGetChangeSet: (payload) => ipcRenderer.invoke('wiki:get-change-set', payload),
  wikiApplyChangeSet: (payload) => ipcRenderer.invoke('wiki:apply-change-set', payload),
  wikiRejectChangeSet: (payload) => ipcRenderer.invoke('wiki:reject-change-set', payload),
  wikiRunLint: (payload) => ipcRenderer.invoke('wiki:run-lint', payload),
  wikiSearch: (payload) => ipcRenderer.invoke('wiki:search', payload),
  wikiRelated: (payload) => ipcRenderer.invoke('wiki:related', payload),
  wikiQuery: (payload) => ipcRenderer.invoke('wiki:query', payload),
  wikiExportMarkdown: (payload) => ipcRenderer.invoke('wiki:export-markdown', payload),
  wikiExportKbZip: (payload) => ipcRenderer.invoke('wiki:export-kb-zip', payload),
  wikiPrewarmEmbedding: (payload) => ipcRenderer.invoke('wiki:prewarm-embedding', payload),
  wikiRetrySearchSync: (payload) => ipcRenderer.invoke('wiki:retry-search-sync', payload),
  wikiRebuildSearchIndex: (payload) => ipcRenderer.invoke('wiki:rebuild-search-index', payload),
  upstreamTokenMeta: (payload) => ipcRenderer.invoke('upstream:token-meta', payload),
  saveUpstreamToken: (payload) => ipcRenderer.invoke('upstream:save-token', payload),
  startWikiImportJob: (payload) => ipcRenderer.invoke('job:start-wiki-import', payload),
  startWikiKbImportJob: (payload) => ipcRenderer.invoke('job:start-wiki-kb-import', payload),
  startWikiSearchDrainJob: (payload) => ipcRenderer.invoke('job:start-wiki-search-drain', payload),
  startWikiSearchRebuildJob: (payload) => ipcRenderer.invoke('job:start-wiki-search-rebuild', payload),
  startWikiSearchOptimizeJob: (payload) => ipcRenderer.invoke('job:start-wiki-search-optimize', payload),
  getJob: (payload) => ipcRenderer.invoke('job:get', payload),
  listJobs: (payload) => ipcRenderer.invoke('job:list', payload),
  cancelJob: (payload) => ipcRenderer.invoke('job:cancel', payload),
  abortChat: (payload) => ipcRenderer.invoke('provider:abort-chat', payload),
  onAgenticRunEvent: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('agentic:run-event', wrapped);
    return () => ipcRenderer.removeListener('agentic:run-event', wrapped);
  },
  onAgenticSshConnectionState: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('agentic:ssh-connection-state', wrapped);
    return () => ipcRenderer.removeListener('agentic:ssh-connection-state', wrapped);
  },
  onAgenticSshAuthPrompt: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('agentic:ssh-auth-prompt', wrapped);
    return () => ipcRenderer.removeListener('agentic:ssh-auth-prompt', wrapped);
  },
  onAgenticSshHostVerificationRequired: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('agentic:ssh-host-verification-required', wrapped);
    return () => ipcRenderer.removeListener('agentic:ssh-host-verification-required', wrapped);
  },
  onChatStream: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('provider:chat-stream', wrapped);
    return () => ipcRenderer.removeListener('provider:chat-stream', wrapped);
  },
  onWikiMaterializeStream: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('wiki:materialize-stream', wrapped);
    return () => ipcRenderer.removeListener('wiki:materialize-stream', wrapped);
  },
  onShutdownProgress: (listener) => {
    const wrapped = (_event, payload) => listener(payload);
    ipcRenderer.on('app:shutdown-progress', wrapped);
    return () => ipcRenderer.removeListener('app:shutdown-progress', wrapped);
  },
  onNavigateBack: (listener) => {
    const wrapped = () => listener();
    ipcRenderer.on('app:navigate-back', wrapped);
    return () => ipcRenderer.removeListener('app:navigate-back', wrapped);
  }
});
