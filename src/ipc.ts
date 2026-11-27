const { normalizeDesktopChatRequest } = require('./chatRequestPolicy');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { BrowserWindow, dialog, ipcMain: electronIpcMain, shell } = require('electron');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { createJobManager } = require('./jobManager');
const { saveOpenWebUiToken, saveOpenWebUiTokenWithConfig, hasOpenWebUiToken, loadOpenWebUiToken, tokenFilename } = require('./secretStore');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig, normalizeRuntimeConfig } = require('./config');
const { normalizeError } = require('./errors');
const { fetchModelCatalog, fallbackModelCatalog } = require('./modelCatalog');
const { normalizeApiPaths } = require('./apiPaths');
const { llmTransportErrorMessage } = require('./llmTransportErrors');
const { resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { applyHotReloadConfig, refreshRuntimeTokenState, upstreamAddressProfileId } = require('./runtimeState');
const { upstreamAddressKey } = require('./urlUtils');
const { runRagWorkerOnce } = require('./ragWorkerRunner');
const { prepareRag } = require('./ragPreparationService');
const { resolveRagDocTopK } = require('./ragOptions');
const { registerKnowledgeRagIpc } = require('./ipc/registerKnowledgeRagIpc');
const { messageReasoningText, textFromTextPartsOnly } = require('./thinkingContent');
const { getWikiVectorSupportStatus } = require('./wikiVectorStore');
const { getWikiSearchDiagnostics, optimizeWikiSearchIndex } = require('./wikiSearchStore');
const { settleSavedEmbeddingDevice } = require('./embeddingDeviceProbe');
const {
  installEmbeddingHost,
  embedTextsWithHost,
  getEmbeddingHostRuntimeStatus,
  getEmbeddingHostTelemetry,
  prewarmEmbeddingHost,
  resetEmbeddingHost
} = require('./embeddingHost');
const {
  getWikiSearchProjectionHostStatus,
  runWikiSearchProjectionProcess
} = require('./wikiSearchProjectionHost');
const { readChatAttachmentDataUrl, sanitizeChatAttachmentMetadata, saveChatAttachment } = require('./attachmentStore');
const {
  ensureAgenticWorkspace,
  refreshWorkspaceMemoryContext,
  listAgenticWorkspaces,
  getAgenticWorkspace,
  touchAgenticWorkspace,
  legacySshWorkspaceHistoryRoot,
  publicAgenticWorkspace
} = require('./agentic/workspaceRegistry');
const { saveSshWorkspacePolicy, pinSshWorkspace } = require('./agentic/ssh/sshWorkspaceRegistry');
const { createSshConnectionController, targetPublicProjection: targetPublicSshTarget } = require('./agentic/ssh/sshConnectionController');
const { vscodeRemoteUri } = require('./agentic/ssh/vscodeRemoteUri');
const {
  getSshGitStatus,
  getSshGitDiff,
  listSshGitWorktrees,
  runSshGitAction,
  initSshGitRepository
} = require('./agentic/ssh/sshGitService');
const {
  inspectAgenticImageArtifact,
  publicAgenticImageArtifact,
  agenticImageArtifactDataUrl
} = require('./agentic/imageArtifacts');
const { createWorkspaceAgenticDraftStore, draftAttachments } = require('./agentic/draftStore');
const { createAgenticRunService } = require('./agentic/agenticRunService');
const { createAgenticSessionStore } = require('./agentic/sessionStore');
const { registerKbFile } = require('./agentic/codexKbRegistration');
const { LIMITS: KNOWLEDGE_LIMITS } = require('./knowledge/contracts');
const { listCodexApprovals, getCodexApproval, decideCodexApproval } = require('./agentic/codexApprovals');
const { shutdownCodexRuns } = require('./agentic/codexRunService');
const { shutdownCodexGeneration } = require('./codexGeneration');
const { createDesktopRunCoordinator } = require('./agentic/desktopRunCoordinator');
const { createDesktopFollowUps } = require('./agentic/desktopFollowUps');
const {
  workspaceRunSummary,
  openAgenticWorkspaceHistory,
  buildWorkspaceConversationMessages
} = require('./agentic/workspaceHistory');
const { readWorkspaceExecutionLog } = require('./agentic/executionLog');
const {
  listManageableSkills,
  listSkills,
  readSkillContent,
  validateSkillContent,
  saveUserSkill,
  importSkillFolder,
  deleteUserSkill,
  setBuiltinSkillEnabled,
  setSkillPinned,
  listSkillFiles,
  writeSkillSupportingFile,
  removeSkillSupportingFile,
  loadSkillUsage
} = require('./agentic/skillStore');
const {
  listSkillPacks,
  installSuperpowersSkillPack
} = require('./agentic/skillPackStore');
const {
  resolveAgenticCommand,
  stripAgenticSlashCommandFromContent,
  clearsCodexGoal
} = require('./agentic/slashCommand');
const { saveWorkspacePolicy } = require('./agentic/workspacePolicy');
const {
  getGitStatus,
  getGitDiff,
  executeGitAction,
  listGitWorktrees,
  initGitRepository
} = require('./agentic/gitService');
const {
  listProcesses,
  getProcess,
  processLogs,
  processNotifications,
  killProcess
} = require('./agentic/tools/processRegistry');
const { resolveCodexExecutable } = require('./agentic/codexProcess');
const {
  installMcpManifestPackage,
  installMcpZipPackage,
  listMcpInstallations,
  removeMcpServerConfig,
  setMcpEnabledConfig,
  setMcpServerEnabledConfig,
  setMcpServerRagSearchEnabledConfig,
  upsertMcpServerConfig
} = require('./agentic/mcpInstallStore');
const {
  createWikiDoc,
  updateWikiDoc,
  moveWikiDoc,
  moveAndUpdateWikiDoc,
  moveWikiDocs,
  reorderWikiDocs,
  reorderWikiFolders,
  deleteWikiDoc,
  deleteWikiDocs,
  listWikiFolders,
  listWikiTreeChildren,
  createWikiFolder,
  renameWikiFolder,
  moveWikiFolder,
  deleteWikiFolder,
  listWikiDocs,
  getWikiDoc,
  draftWikiEditWithLlm,
  createWikiChangeSet,
  listWikiChangeSets,
  getWikiChangeSet,
  applyWikiChangeSet,
  rejectWikiChangeSet,
  runWikiLint,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  exportMarkdown,
  exportKbZip,
  importKbZip,
  wikiStats,
  scheduleSearchProjectionDrain,
  pauseBackgroundSearchProjectionDrains,
  resumeBackgroundSearchProjectionDrains,
  stopBackgroundSearchProjectionDrains
} = require('./wikiStore');
const {
  createTrustedIpcMain,
  isTrustedRendererUrl,
  trustedRendererUrl
} = require('./ipc/trustedIpc');
const {
  asBoolean,
  asNonNegativeInt,
  asObject,
  asObjectArray,
  asPositiveInt,
  asString,
  asStringArray,
  hasPayloadKey
} = require('./ipc/payload');
const { registerSystemIpc } = require('./ipc/registerSystemIpc');
const { registerKnowledgeImportIpc } = require('./ipc/registerKnowledgeImportIpc');
const { buildKnowledgeRuntime } = require('./knowledge/compositionRuntime');

const STREAM_RETURN_PREVIEW_CHARS = 32768;
const WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const WIKI_LIST_DOCS_LIMIT_MAX = 100000;

function createSearchProjectionWorkerCoordinator({ getAppliedConfig, pause, resume }) {
  let active = false;

  function busyError() {
    const err = new Error('search_projection_worker_busy');
    (err as any).code = 'search_projection_worker_busy';
    return err;
  }

  async function begin() {
    const appliedConfig = getAppliedConfig();
    await pause(appliedConfig);
    let claimed = false;
    let finalized = false;
    const finalize = () => {
      if (finalized) return;
      finalized = true;
      if (claimed) active = false;
      resume(appliedConfig);
    };
    try {
      if (active) throw busyError();
      active = true;
      claimed = true;
      return { appliedConfig, finalize };
    } catch (err) {
      finalize();
      throw err;
    }
  }

  async function run(task) {
    const coordination = await begin();
    try {
      return await task(coordination.appliedConfig);
    } finally {
      coordination.finalize();
    }
  }

  return { begin, run };
}

function fileModeConfig(config) {
  const cfg = asObject(config);
  return {
    ...cfg,
    wiki: {
      ...asObject(cfg.wiki),
      databaseMode: 'file'
    }
  };
}

function isMemoryWikiConfig(wikiConfig: any = {}) {
  return false;
}

function fileModeManualSearchConfig(config) {
  const cfg = fileModeConfig(config);
  return {
    ...cfg,
    wiki: {
      ...asObject(cfg.wiki),
      searchSyncMode: 'manual'
    }
  };
}

function vscodeFileUriForPath(targetPath) {
  const normalized = path.resolve(targetPath).replace(/\\/g, '/');
  const encodedPath = normalized
    .split('/')
    .map((segment, index) => {
      if (index === 0 && /^[A-Za-z]:$/.test(segment)) return segment;
      return encodeURIComponent(segment);
    })
    .join('/');
  return `vscode://file/${encodedPath}`;
}

function streamDeltaParts(parsed) {
  const delta = parsed?.choices?.[0]?.delta;
  const content = typeof delta?.content === 'string' ? delta.content : '';
  const reasoning = messageReasoningText(delta, { preserveWhitespace: true });
  return {
    content: reasoning && content === reasoning ? '' : content,
    reasoning
  };
}

const extractTextContent = textFromTextPartsOnly;

function createAbortError(reason) {
  const err = new Error(String(reason || 'aborted'));
  err.name = 'AbortError';
  return err;
}

function compactStreamErrorField(value, maxChars = 2000) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 3))}...`;
}

function serializeStreamErrorCause(cause, depth = 0) {
  if (cause == null || depth > 2) return null;
  if (typeof cause !== 'object') {
    const message = compactStreamErrorField(cause, 1000);
    return message ? { message } : null;
  }
  const details: any = {};
  for (const field of ['name', 'message', 'code', 'syscall', 'address']) {
    const value = compactStreamErrorField(cause?.[field], field === 'message' ? 1000 : 240);
    if (value) details[field] = value;
  }
  for (const field of ['errno', 'port']) {
    const value = cause?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) details[field] = value;
    else if (typeof value === 'string' && value.trim()) details[field] = compactStreamErrorField(value, 120);
  }
  const socket = cause?.socket && typeof cause.socket === 'object' ? cause.socket : null;
  if (socket) {
    const socketDetails: any = {};
    for (const field of ['localAddress', 'remoteAddress', 'remoteFamily']) {
      const value = compactStreamErrorField(socket[field], 240);
      if (value) socketDetails[field] = value;
    }
    for (const field of ['localPort', 'remotePort', 'timeout', 'bytesWritten', 'bytesRead']) {
      const value = Number(socket[field]);
      if (Number.isFinite(value)) socketDetails[field] = value;
    }
    if (Object.keys(socketDetails).length) details.socket = socketDetails;
  }
  const nestedCause = serializeStreamErrorCause(cause?.cause, depth + 1);
  if (nestedCause) details.cause = nestedCause;
  const stack = compactStreamErrorField(cause?.stack, 3000);
  if (stack) details.stack = stack;
  if (Object.keys(details).length) return details;
  const message = compactStreamErrorField(cause, 1000);
  return message ? { message } : null;
}

function agenticStreamErrorDetails(error, fallback = 'agentic_run_failed') {
  return require('./errorDiagnostics').captureErrorDiagnostics(error || fallback, {
    currentFunction: 'agenticStreamErrorDetails', sourceFile: 'src/ipc.ts', phase: 'ipc_error'
  });
}

function createAgenticStreamErrorEvent(error, fallback = 'agentic_run_failed') {
  const details = agenticStreamErrorDetails(error, fallback);
  return {
    type: 'stream_error',
    message: details.message,
    output: {
      ok: false,
      status: 'failed',
      error: details.message,
      ...details
    }
  };
}

const AGENTIC_IMAGE_PART_MAX_COUNT = 4;
const AGENTIC_IMAGE_DATA_URL_MAX_CHARS = 3 * 1024 * 1024;

function isValidAgenticImageDataUrl(value) {
  const text = String(value || '').trim();
  if (!text || text.length > AGENTIC_IMAGE_DATA_URL_MAX_CHARS) return false;
  return /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(text);
}

function normalizeAgenticUserContentPart(part: any = {}, counters: any = {}) {
  if (!part || typeof part !== 'object') return null;
  if (part.type === 'text') {
    const text = String(part.text || '');
    return text ? { type: 'text', text } : null;
  }
  if (part.type === 'image_url') {
    if (Number(counters.imageParts || 0) >= AGENTIC_IMAGE_PART_MAX_COUNT) return null;
    const imageUrl = part.image_url && typeof part.image_url === 'object' ? part.image_url : {};
    const url = String(imageUrl.url || '').trim();
    if (!isValidAgenticImageDataUrl(url)) return null;
    counters.imageParts = Number(counters.imageParts || 0) + 1;
    return { type: 'image_url', image_url: { url } };
  }
  return null;
}

function normalizeAgenticUserContent(value, fallbackText = '') {
  const fallback = String(fallbackText || '').trim();
  if (!Array.isArray(value)) return fallback;
  const counters = { imageParts: 0 };
  const parts = value
    .map((part) => normalizeAgenticUserContentPart(part, counters))
    .filter(Boolean);
  if (!parts.length) return fallback;
  return parts;
}

function sanitizeAgenticAttachmentList(value) {
  return (Array.isArray(value) ? value : [])
    .slice(0, AGENTIC_IMAGE_PART_MAX_COUNT)
    .map((row) => sanitizeChatAttachmentMetadata(row))
    .filter((row) => row.id || row.path || row.thumbnailDataUrl || (row.kind === 'text' && row.name && (row.textLength || row.preview)));
}

function resolveAgenticThreadModel(options: any = {}) {
  const requestedModel = String(options.requestedModel || '').trim();
  const lockedModel = String(options.workspaceModel || '').trim();
  if (requestedModel && lockedModel && requestedModel !== lockedModel) {
    throw new Error('agentic_thread_model_mismatch');
  }
  const model = lockedModel || requestedModel || String(options.fallbackModel || '').trim();
  if (!model) throw new Error('model_required');
  return model;
}

function decodeRagTraceHeader(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function redactConfigSecrets(config) {
  const cloned = JSON.parse(JSON.stringify(config || {}));
  if (cloned.upstream && Object.prototype.hasOwnProperty.call(cloned.upstream, 'token')) {
    delete cloned.upstream.token;
  }
  return cloned;
}

function buildConfigSnapshot(dataRoot, appliedConfig) {
  const savedConfig = loadRuntimeConfig(dataRoot);
  return {
    defaults: redactConfigSecrets(defaultConfig()),
    applied: redactConfigSecrets(appliedConfig),
    saved: redactConfigSecrets(savedConfig),
    restartRequired: JSON.stringify(savedConfig) !== JSON.stringify(appliedConfig)
  };
}

function buildTokenMeta(dataRoot, profileId) {
  const tokenFile = tokenFilename(profileId);
  const tokenPath = path.join(dataRoot, 'secrets', tokenFile);
  const exists = hasOpenWebUiToken(dataRoot, profileId);
  let sizeBytes = 0;
  let modifiedAt = 0;
  if (exists) {
    try {
      const stat = fs.statSync(tokenPath);
      sizeBytes = stat.size;
      modifiedAt = stat.mtimeMs;
    } catch {
      // Best-effort metadata only.
    }
  }
  return {
    profileId,
    exists,
    tokenFile,
    tokenPath,
    sizeBytes,
    modifiedAt
  };
}

function createWorkerCancelState() {
  return new Int32Array(new SharedArrayBuffer(4));
}

function startWorker(scriptFile, jobData, onMessage, onError, onExit) {
  const cancelState = createWorkerCancelState();
  const worker = new Worker(path.join(__dirname, 'workers', scriptFile), {
    workerData: {
      ...(jobData || {}),
      cancelBuffer: cancelState.buffer
    }
  });
  worker.cancelState = cancelState;
  worker.on('message', onMessage);
  worker.on('error', onError);
  worker.on('exit', onExit);
  return worker;
}

function startWikiKbImportWorker(jobData, onMessage, onError, onExit) {
  return startWorker('wikiKbImportWorker.js', jobData, onMessage, onError, onExit);
}

function startWikiSearchProjectionProcess(jobData, onMessage, onError, onExit) {
  const emitter: any = new EventEmitter();
  const controller = new AbortController();
  let settled = false;
  let finishCompletion;
  const completion = new Promise((resolve) => {
    finishCompletion = resolve;
  });
  emitter.on('message', onMessage);
  emitter.on('error', onError);
  emitter.on('exit', onExit);
  emitter.postMessage = (message) => {
    if (message?.type === 'cancel' && !controller.signal.aborted) {
      controller.abort('job_canceled');
    }
  };
  emitter.terminate = async () => {
    if (!controller.signal.aborted) controller.abort('job_canceled');
    await completion;
    return 0;
  };
  emitter.unref = () => emitter;
  setImmediate(async () => {
    try {
      const payload = jobData && typeof jobData === 'object' ? jobData : {};
      const result = await runWikiSearchProjectionProcess(
        String(payload.dataRoot || ''),
        payload,
        payload.wikiConfig || {},
        {
          signal: controller.signal,
          keepAlive: true,
          idleTimeoutMs: WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS,
          overallTimeoutMs: WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS,
          onStatus: (status) => emitter.emit('message', status)
        }
      );
      emitter.emit('message', { type: 'result', result });
    } catch (err) {
      emitter.emit('message', {
        type: 'error',
        error: normalizeError(err, 'wiki_search_projection_process_failed')
      });
    } finally {
      if (!settled) {
        settled = true;
        emitter.emit('exit', controller.signal.aborted ? 1 : 0);
        finishCompletion();
      }
    }
  });
  return emitter;
}

function runRagWorkerForPrepare(workerData, signal, options: any = {}) {
  return prepareRag(workerData, {
    signal,
    abortReason: 'rag_prepare_aborted',
    mode: 'inline_rerank',
    createMcpClient: options.createMcpClient,
    ...(typeof options.searchWikiDocs === 'function' ? { searchWikiDocs: options.searchWikiDocs } : {})
  });
}

function isJobCanceledError(err) {
  const normalized = normalizeError(err, 'job_canceled');
  const code = String(normalized.code || '');
  const message = String(normalized.message || '');
  return code === 'job_canceled' || message === 'job_canceled' || message.startsWith('job_canceled:');
}

function requestWorkerCancel(worker) {
  if (worker?.cancelState) {
    try {
      Atomics.store(worker.cancelState, 0, 1);
    } catch {
      // Best-effort: message-based fallback remains below.
    }
  }
  if (!worker || typeof worker.postMessage !== 'function') return;
  try {
    worker.postMessage({ type: 'cancel' });
  } catch {
    // Best-effort: fallback terminate path is handled separately.
  }
}

async function cancelWorkerGracefully(worker, timeoutMs = 750) {
  if (!worker) return;
  requestWorkerCancel(worker);

  await new Promise<void>((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      worker.off?.('exit', finish);
      worker.off?.('error', finish);
      resolve();
    };

    worker.once('exit', finish);
    worker.once('error', finish);
    timer = setTimeout(async () => {
      if (settled) return;
      settled = true;
      worker.off?.('exit', finish);
      worker.off?.('error', finish);
      try {
        await worker.terminate();
      } catch {
        // Ignore terminate races.
      }
      resolve();
    }, timeoutMs);
  });
}

async function withManagedMcpClient(createMcpClient, purpose, operation) {
  if (typeof createMcpClient !== 'function') throw new Error('mcp_process_client_unavailable');
  const client = createMcpClient({ purpose });
  try {
    return await operation(client);
  } finally {
    await client?.close?.();
  }
}

async function getManagedMcpStatus(createMcpClient) {
  return withManagedMcpClient(createMcpClient, 'admin_status', async (client) => {
    const status = await client.status();
    const startingServers = status.servers.filter((server) => server.state === 'starting');
    if (!startingServers.length) return status;

    // Join discovery before the Admin screen renders its connection result.
    await Promise.allSettled(startingServers.map((server) => client.discoverServer(server.id)));
    return client.status();
  });
}

async function testManagedMcpServer(createMcpClient, serverId) {
  const id = String(serverId || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  return withManagedMcpClient(createMcpClient, 'admin_test', async (client) => {
    const discovery = await client.discoverServer(id, { force: true, probeAll: true });
    return {
      ok: discovery?.available === true,
      server: discovery?.server || { id, title: id },
      serverVersion: discovery?.serverVersion || null,
      tools: Array.isArray(discovery?.tools) ? discovery.tools.length : 0,
      resources: Array.isArray(discovery?.resources) ? discovery.resources.length : 0,
      resourceTemplates: Array.isArray(discovery?.resourceTemplates) ? discovery.resourceTemplates.length : 0,
      prompts: Array.isArray(discovery?.prompts) ? discovery.prompts.length : 0,
      error: String(discovery?.error || ''),
      stderr: String(discovery?.stderr || '')
    };
  });
}

async function reloadManagedMcp(options: any = {}) {
  const configureMcpHost = options.configureMcpHost;
  if (typeof configureMcpHost !== 'function') throw new Error('mcp_process_configure_unavailable');
  const agenticConfig = options.agenticConfig && typeof options.agenticConfig === 'object'
    ? options.agenticConfig
    : {};
  const selectedId = String(options.serverId || '').trim();
  const configuredIds = Array.isArray(agenticConfig?.mcp?.servers)
    ? agenticConfig.mcp.servers.filter((server) => server?.enabled === true).map((server) => String(server.id || '')).filter(Boolean)
    : [];
  const forceServerIds = selectedId ? [selectedId] : configuredIds;
  await configureMcpHost(agenticConfig, { forceServerIds });
  return withManagedMcpClient(options.createMcpClient, 'admin_reload', async (client) => {
    if (selectedId) await client.discoverServer(selectedId, { force: true, probeAll: true });
    else await client.discoverAll({ force: true, probeAll: true });
    return client.status();
  });
}

function configureMcpAfterSave(savedConfig, configureMcpHost, onError = (_err: any) => {}) {
  if (typeof configureMcpHost !== 'function') return Promise.resolve(null);
  const agenticConfig = savedConfig?.agentic && typeof savedConfig.agentic === 'object'
    ? savedConfig.agentic
    : {};
  return Promise.resolve()
    .then(() => configureMcpHost(agenticConfig))
    .catch((err) => {
      try {
        onError(err);
      } catch {
        // Configuration is already saved; diagnostics must not reject the save response.
      }
      return null;
    });
}

function registerIpc({
  runtimeState,
  chatService,
  dataRoot,
  logFile,
  onLog = null,
  onErrorLog = null,
  historyStore,
  requestAppQuit = () => {},
  ipcMainDelegate = electronIpcMain,
  wikiApplyChangeSet = applyWikiChangeSet,
  createMcpClient = null,
  configureMcpHost = null,
  sshConnectionController = null,
  workspaceMemory = null
}) {
  const ipcMain = createTrustedIpcMain(ipcMainDelegate, {
    allowMissingSenderUrl: (process as any).type !== 'browser'
  });
  const sshConnections = sshConnectionController || createSshConnectionController({ dataRoot });
  const agenticDrafts = createWorkspaceAgenticDraftStore(dataRoot, openHistoryById);
  const publishSshEvent = (channel, payload) => {
    const windows = typeof BrowserWindow?.getAllWindows === 'function' ? BrowserWindow.getAllWindows() : [];
    for (const window of windows) {
      const contents = window?.webContents;
      if (!contents || contents.isDestroyed?.()) continue;
      try {
        contents.send(channel, payload);
      } catch {
        // Main retains session/prompt state while the renderer reloads.
      }
    }
  };
  sshConnections.on('state', (event) => publishSshEvent('agentic:ssh-connection-state', event));
  sshConnections.on('auth-prompt', (event) => publishSshEvent('agentic:ssh-auth-prompt', event));
  sshConnections.on('host-verification', (event) => publishSshEvent('agentic:ssh-host-verification-required', event));
  installEmbeddingHost();

  function getAppliedConfig() {
    return runtimeState?.appliedConfig || defaultConfig();
  }

  function getUpstreamProfileId() {
    return String(runtimeState?.upstreamProfileId || getAppliedConfig()?.upstream?.profileId || 'default');
  }

  function getUpstreamToken() {
    return String(runtimeState?.upstreamToken || '');
  }

  async function openHistory(workspace, workspaceBackend = null) {
    if (workspace.kind !== 'ssh') return await openAgenticWorkspaceHistory(workspace);
    const backend = workspaceBackend || await sshConnections.createWorkspaceBackend(workspace, undefined, { requireConnected: true });
    return await openAgenticWorkspaceHistory(workspace, backend, legacySshWorkspaceHistoryRoot(dataRoot, workspace));
  }

  async function openHistoryById(workspaceId) {
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    return await openHistory(workspace);
  }

  function buildAgenticRuntime(model) {
    const appliedConfig = getAppliedConfig();
    const upstreamMaxBytes = Number(appliedConfig?.rag?.upstreamMaxBytes || 0) || undefined;
    return {
      apiMode: appliedConfig?.agentic?.apiMode || 'responses',
      baseUrl: String(appliedConfig?.upstream?.baseUrl || '').trim(),
      fileWriteChunkingEnabled: appliedConfig?.upstream?.fileWriteChunkingEnabled === true,
      fileWriteChunkMaxChars: appliedConfig?.upstream?.fileWriteChunkMaxChars ?? 4000,
      model,
      modelMeta: appliedConfig?.upstream?.modelMeta || {},
      modelOverrides: appliedConfig?.upstream?.modelOverrides || {},
      apiPaths: normalizeApiPaths(appliedConfig?.apiPaths),
      token: getUpstreamToken(),
      timeoutMs: Number(appliedConfig?.upstream?.timeoutMs || 900000),
      upstreamMaxBytes,
      maxBodyBytes: upstreamMaxBytes
    };
  }

  function agenticWorkspaceRootFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace?.root) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') throw new Error('ssh_workspace_local_path_unavailable');
    const targetPath = path.resolve(workspace.root);
    let stat;
    try {
      stat = fs.statSync(targetPath);
    } catch {
      throw new Error(`workspace_not_found:${targetPath}`);
    }
    if (!stat.isDirectory()) throw new Error(`workspace_not_directory:${targetPath}`);
    return targetPath;
  }

  function agenticImageArtifactFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const artifactPath = asString(p, 'path', '', 4096).trim();
    if (!workspaceId) throw new Error('workspace_required');
    if (!artifactPath) throw new Error('image_artifact_path_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace?.root) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') throw new Error('ssh_workspace_artifacts_unsupported');
    return inspectAgenticImageArtifact({
      workspaceRoot: workspace.root,
      workspaceId,
      policy: workspace.policy || {},
      path: artifactPath
    });
  }

  function buildRagWorkerUpstreamConfig() {
    const appliedConfig = getAppliedConfig();
    const upstreamMaxBytes = Number(appliedConfig?.rag?.upstreamMaxBytes || 0) || undefined;
    return {
      baseUrl: appliedConfig?.upstream?.baseUrl || '',
      model: appliedConfig?.upstream?.model || '',
      modelMeta: appliedConfig?.upstream?.modelMeta || {},
      modelOverrides: appliedConfig?.upstream?.modelOverrides || {},
      apiPaths: appliedConfig?.apiPaths || {},
      token: getUpstreamToken(),
      timeoutMs: Number(appliedConfig?.upstream?.timeoutMs || 900000),
      upstreamMaxBytes,
      maxBodyBytes: upstreamMaxBytes
    };
  }

  function resolveSafeDocTopK(ragInput) {
    return resolveRagDocTopK(asObject(ragInput).doc_top_k, getAppliedConfig()?.rag);
  }

  function normalizeRagContextError(ragInput) {
    const row = asObject(asObject(ragInput).context_error || asObject(ragInput).contextError);
    const status = Number(row.status || 0);
    const requestedTokens = Number(row.requested_tokens ?? row.requestedTokens ?? 0);
    const availableTokens = Number(row.available_context_tokens ?? row.availableContextTokens ?? 0);
    if (![400, 413].includes(status) || !Number.isFinite(availableTokens) || availableTokens <= 0) return null;
    return {
      status,
      requestedTokens: Number.isFinite(requestedTokens) && requestedTokens > 0 ? Math.floor(requestedTokens) : 0,
      availableContextTokens: Math.floor(availableTokens),
      message: String(row.message || '').slice(0, 500)
    };
  }

  const config: any = new Proxy(
    {},
    {
      get(_target, prop) {
        return getAppliedConfig()?.[prop];
      }
    }
  );
  const jobs = createJobManager();
  const activeWorkerByJobId = new Map();
  const activeChatRequestById = new Map();

  function publishDesktopAgenticEvent(channel, payload) {
    const windows = typeof BrowserWindow?.getAllWindows === 'function'
      ? BrowserWindow.getAllWindows()
      : [];
    for (const window of windows) {
      const contents = window?.webContents;
      if (!contents || contents.isDestroyed?.()) continue;
      try {
        contents.send(channel, payload);
      } catch {
        // Main owns the run independently from renderer delivery.
      }
    }
  }
  const desktopAgenticRuns = createDesktopRunCoordinator({
    runService: createAgenticRunService({ registerKbFile: registerAgenticKbFile, workspaceMemory }),
    publishEvent: envelope => publishDesktopAgenticEvent('agentic:run-event', envelope),
    requireInitialPersist: true,
    persistRun: (snapshot, context) => context.history.save(snapshot),
    onCompletedPersisted: (saved, options) => workspaceMemory?.completed(options, saved),
    onSettled: run => desktopAgenticFollowUps.settled(run),
    onPersistenceError: (error, run) => onLog?.(`agentic_history_write_failed run_id=${run.runId} code=${error?.code || error?.message || 'unknown'}`)
  });
  const desktopAgenticFollowUps = createDesktopFollowUps({
    runs: desktopAgenticRuns,
    startRun: input => startAgenticRun(input, true),
    steerRun: steerAgenticRun,
    publish: snapshot => publishDesktopAgenticEvent('agentic:follow-up-state', snapshot)
  });

  async function steerAgenticRun(scope, input) {
    await desktopAgenticRuns.steer(scope, {
      content: input.userContent,
      text: input.rawPrompt,
      attachmentCount: input.attachments.length
    });
  }

  async function startDesktopAgenticExecution(input: any = {}) {
    const { workspace, run } = input;
    const appliedConfig = getAppliedConfig();
    const requestedModel = input.requestedModel;
    const fallbackModel = appliedConfig?.upstream?.model;
    const runtime = buildAgenticRuntime(requestedModel || fallbackModel);
    const workspaceContext = {
      workspaceId: workspace.id,
      workspaceRoot: workspace.canonicalRoot || workspace.root,
      rootLabel: workspace.rootLabel,
      kind: workspace.kind || 'local',
      platform: workspace.kind === 'ssh' ? 'linux' : process.platform,
      backend: null,
      projectContext: null,
      displayName: workspace.displayName,
      policy: workspace.policy,
      policyHash: workspace.policyHash
    };
    const executeOptions: any = {
      runtime,
      dataRoot,
      workspaceStorageRoot: legacySshWorkspaceHistoryRoot(dataRoot, workspace) || workspaceContext.workspaceRoot,
      workspaceContext,
      wikiConfig: appliedConfig?.wiki || {},
      historyStore,
      threadId: run.threadId,
      sessionId: run.runId,
      runId: run.runId,
      rawPrompt: run.rawPrompt,
      approvalResume: input.approvalResume || null,
      agenticCommand: input.agenticCommand || null,
      longForm: input.longForm === true,
      maxSteps: input.maxSteps,
      agenticConfig: appliedConfig?.agentic || {},
      ragConfig: appliedConfig?.rag || {},
      ragEnabled: appliedConfig?.rag?.enabledDefault !== false,
      onLog,
      createMcpClient
    };
    if (workspaceMemory) {
      executeOptions.refreshWorkspaceMemoryContext = () => ({
        ...refreshWorkspaceMemoryContext(dataRoot, workspaceContext),
        executionMode: getAppliedConfig()?.agentic?.approvals?.executionMode
      });
      executeOptions.workspaceMemoryDeadline = Date.now() + runtime.timeoutMs;
      executeOptions.workspaceMemoryCutoff = 0;
      // Freeze the completed-run cutoff before waiting for an SSH connection.
      try { executeOptions.workspaceMemoryCutoff = workspaceMemory.activate(executeOptions) ?? 0; }
      catch { /* A failed queue lookup can still use the readable project file. */ }
    }
    try {
      if (workspace.kind === 'ssh') workspaceContext.backend = await sshConnections.createWorkspaceBackend(workspace);
      const history = await openHistory(workspace, workspaceContext.backend);
      const scope = { workspaceId: workspace.id, threadId: run.threadId };
      const historyScope = history.files.remote ? { threadId: run.threadId } : scope;
      const { runs: recentRuns, hasMore } = await history.list({ ...historyScope, limit: 12 });
      const firstStoredModel = runs => runs.find(row => String(row.model || '').trim())?.model;
      const workspaceModel = firstStoredModel(recentRuns) ||
        (hasMore ? firstStoredModel((await history.list({ ...historyScope, historyIndex: true })).runs) : '');
      const model = resolveAgenticThreadModel({ workspaceModel, requestedModel, fallbackModel });
      const modelProfile = resolveOpenAiModelProfile(model, runtime.modelMeta, runtime.modelOverrides);
      let priorRuns = recentRuns;
      if (!history.files.remote && !priorRuns.length) {
        try {
          const legacyStore = createAgenticSessionStore(dataRoot);
          if (fs.existsSync(legacyStore.getStorePath())) {
            priorRuns = legacyStore.listRuns(run.threadId, 12, {
              workspaceId: workspace.id,
              includeMessages: true,
              messageLimit: 24
            });
          }
        } catch {
          // Older local projects may still have conversations in the app database.
        }
      }
      Object.assign(executeOptions, {
        runtime: { ...runtime, model, modelProfile },
        modelProfile,
        workspaceFiles: history.files,
        workspaceHistory: history,
        messages: buildWorkspaceConversationMessages(priorRuns, input.currentContent)
      });
      if (ipcShuttingDown) throw new Error('app_shutting_down');
      if (!input.queued && desktopAgenticFollowUps.isStarting(scope)) throw new Error('agentic_follow_up_busy');
      const accepted = desktopAgenticRuns.start({
        queued: input.queued,
        history: {
          async save(snapshot) {
            if (snapshot.status === 'running' && input.submittedAttachments?.length) {
              await history.saveAttachments(snapshot.runId, input.submittedAttachments);
            }
            return await history.save(snapshot);
          }
        },
        run: { ...run, model, workspaceRoot: history.files.root, startedAt: new Date().toISOString() },
        executeOptions
      });
      if (!await desktopAgenticRuns.waitForStart(run.runId)) throw new Error('agentic_workspace_history_write_failed');
      return accepted;
    } catch (error) {
      try { workspaceMemory?.release?.(executeOptions); }
      catch { /* Release must preserve the startup error. */ }
      throw error;
    }
  }

  let ipcShuttingDown = false;
  let ipcShutdownPromise: Promise<any> | null = null;
  const searchProjectionWorkerCoordinator = createSearchProjectionWorkerCoordinator({
    getAppliedConfig,
    pause: (appliedConfig) => pauseBackgroundSearchProjectionDrains(dataRoot, appliedConfig),
    resume: (appliedConfig) => resumeBackgroundSearchProjectionDrains(dataRoot, appliedConfig)
  });
  const workerExtras = (value, result, msg) => {
    return typeof value === 'function' ? value(result, msg) : value || null;
  };

  ipcMain.handle('app:request-shutdown', async () => {
    setImmediate(() => requestAppQuit());
    return { ok: true };
  });

  function postWorkerMessage(worker, message) {
    try {
      worker?.postMessage?.(message);
      return true;
    } catch {
      return false;
    }
  }

  function handleWorkerEmbeddingRequest(worker, msg) {
    if (!msg || typeof msg !== 'object' || msg.type !== 'embedding_request') return false;
    const requestId = String(msg.requestId || '');
    if (ipcShuttingDown) {
      postWorkerMessage(worker, {
        type: 'embedding_error',
        requestId,
        error: normalizeError(new Error('app_shutting_down'), 'embedding_host_failed')
      });
      return true;
    }
    const config = asObject(msg.config);
    const options = {
      ...asObject(msg.options),
      priority: String(msg.priority || asObject(msg.options).priority || 'index')
    };
    embedTextsWithHost(Array.isArray(msg.texts) ? msg.texts : [], config, options)
      .then((vectors) => {
        postWorkerMessage(worker, {
          type: 'embedding_response',
          requestId,
          vectors,
          runtimeStatus: getEmbeddingHostRuntimeStatus(config) || {}
        });
      })
      .catch((err) => {
        postWorkerMessage(worker, {
          type: 'embedding_error',
          requestId,
          error: normalizeError(err, 'embedding_host_failed')
        });
      });
    return true;
  }

  function wikiSearchProjectionConfig(configValue: any = null) {
    const cfg = configValue && typeof configValue === 'object' ? configValue : getAppliedConfig()?.wiki || {};
    return {
      ...(cfg.wiki && typeof cfg.wiki === 'object' ? cfg.wiki : cfg),
      databaseMode: 'file'
    };
  }

  function wikiSearchProjectionBatchSize(configValue: any = null, input: any = {}) {
    const cfg = wikiSearchProjectionConfig(configValue);
    const value = Number(input.batchSize ?? input.batch_size ?? cfg.searchProjectionBatchSize ?? 64);
    return Math.max(1, Math.min(256, Number.isFinite(value) ? Math.floor(value) : 64));
  }

  function embeddingRuntimeConfigFingerprint(configValue: any = null) {
    const cfg = asObject(configValue);
    const wiki = asObject(cfg.wiki || cfg);
    const semanticSearchEnabled = wiki.semanticSearchEnabled !== false;
    const provider = semanticSearchEnabled
      ? String(wiki.embeddingProvider || wiki.provider || 'disabled').trim().toLowerCase().replace(/-/g, '_')
      : 'disabled';
    if (provider !== 'local_transformers') return JSON.stringify({ provider });
    return JSON.stringify({
      provider,
      model: String(wiki.embeddingModel || wiki.model || '').trim(),
      device: String(wiki.embeddingDevice || wiki.device || 'auto').trim().toLowerCase(),
      dtype: String(wiki.embeddingDtype || wiki.dtype || 'q8').trim().toLowerCase()
    });
  }

  function shouldResetEmbeddingHostForConfigSave(previousConfig, nextConfig) {
    return embeddingRuntimeConfigFingerprint(previousConfig) !== embeddingRuntimeConfigFingerprint(nextConfig);
  }

  function saveMcpRuntimeConfig(nextConfig, options: any = {}) {
    const savedConfig = saveRuntimeConfig(dataRoot, normalizeRuntimeConfig(nextConfig));
    applyHotReloadConfig(runtimeState, dataRoot, savedConfig);
    if (options.configureHost !== false) void configureMcpAfterSave(savedConfig, configureMcpHost);
    return buildConfigSnapshot(dataRoot, getAppliedConfig());
  }

  async function testInstalledMcpServer(snapshot, server) {
    try {
      const agenticConfig = snapshot.saved?.agentic || snapshot.applied?.agentic || defaultConfig().agentic;
      if (typeof configureMcpHost === 'function') await configureMcpHost(agenticConfig);
      return await testManagedMcpServer(createMcpClient, server.id);
    } catch (err) {
      return {
        ok: false,
        server,
        tools: 0,
        resources: 0,
        resourceTemplates: 0,
        prompts: 0,
        error: String(err?.message || err || 'mcp_test_failed_after_install'),
        stderr: ''
      };
    }
  }

  function runWikiSearchProjectionOnce(payload: any = {}, options: any = {}) {
    return runWikiSearchProjectionProcess(
      String(payload.dataRoot || ''),
      payload,
      payload.wikiConfig || {},
      {
        signal: options.signal,
        keepAlive: true,
        idleTimeoutMs: WIKI_SEARCH_PROJECTION_IDLE_TIMEOUT_MS,
        overallTimeoutMs: WIKI_SEARCH_PROJECTION_OVERALL_TIMEOUT_MS,
        onStatus: options.onStatus
      }
    );
  }

  function applyDetailedWorkerStatus(jobId, msg) {
    jobs.updateJob(jobId, {
      status: String(msg.status || 'running'),
      phase: String(msg.phase || ''),
      progress: msg.progress && typeof msg.progress === 'object' ? msg.progress : null,
      stats: msg.stats && typeof msg.stats === 'object' ? msg.stats : null,
      meta: msg.meta && typeof msg.meta === 'object' ? msg.meta : null
    });
  }

  function applyWorkerTrace(jobId, msg) {
    const trace = msg.row && typeof msg.row === 'object' ? msg.row : null;
    if (!trace) return;
    jobs.updateJob(jobId, {
      meta: {
        ...(jobs.getJob(jobId)?.meta || {}),
        last_trace: trace
      }
    });
  }

  function startManagedWorkerJob({
    kind,
    payload,
    initialStatus,
    initialExtras = null,
    activeMap = null,
    activeKey = '',
    startWorker,
    workerData,
    errorCode,
    workerErrorFallback,
    exitFallback,
    onStatus = null,
    onTrace = null,
    completedExtras = null,
    canceledExtras = null,
    failedExtras = null,
    onResult = null,
    onFinalize = null
  }) {
    if (ipcShuttingDown) throw new Error('app_shutting_down');
    const jobId = jobs.startJob(kind, payload);
    if (activeMap && activeKey) {
      activeMap.set(activeKey, jobId);
    }
    if (initialStatus) {
      jobs.setStatus(jobId, initialStatus, '', initialExtras);
    }

    let finalized = false;
    const finalize = (status, error = '', extras = null) => {
      if (finalized) return;
      finalized = true;
      const finalStatus = status || 'completed';
      const finalError = finalStatus === 'failed' ? error || errorCode : error;
      jobs.setStatus(jobId, finalStatus, finalError, extras);
      if (activeMap && activeKey && activeMap.get(activeKey) === jobId) {
        activeMap.delete(activeKey);
      }
      activeWorkerByJobId.delete(jobId);
      if (typeof onFinalize === 'function') onFinalize(jobId, finalStatus);
    };

    let worker;
    const handleMessage = (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (handleWorkerEmbeddingRequest(worker, msg)) return;
      if (msg.type === 'status') {
        if (onStatus) onStatus(jobId, msg);
        else if (msg.status) jobs.setStatus(jobId, String(msg.status));
        return;
      }
      if (msg.type === 'trace') {
        if (onTrace) onTrace(jobId, msg);
        return;
      }
      if (msg.type === 'result') {
        const result = msg.result || null;
        jobs.setResult(jobId, result);
        if (typeof onResult === 'function') {
          try {
            onResult(result, jobId);
          } catch {
            // Follow-up background work must not change the completed import result.
          }
        }
        if (String(kind || '').startsWith('wiki_search_') && result && result.ok === false) {
          const resultError = String(
            result.reason ||
            result.errors?.[0]?.error ||
            errorCode ||
            'wiki_search_job_failed'
          );
          finalize('failed', resultError, workerExtras(failedExtras, result, {
            ...msg,
            error: { code: errorCode, message: resultError }
          }));
          return;
        }
        finalize('completed', '', workerExtras(completedExtras, result, msg));
        return;
      }
      if (msg.type === 'error') {
        if (isJobCanceledError(msg.error) || jobs.isCancelRequested(jobId)) {
          finalize('canceled', '', workerExtras(canceledExtras, null, msg));
          return;
        }
        const e = normalizeError(msg.error, errorCode);
        finalize('failed', `${e.code}:${e.message}`, workerExtras(failedExtras, null, msg));
      }
    };

    try {
      worker = startWorker(
        typeof workerData === 'function' ? workerData(jobId) : workerData,
        handleMessage,
        (err) => {
          if (jobs.isCancelRequested(jobId) || isJobCanceledError(err)) {
            finalize('canceled', '', workerExtras(canceledExtras, null, { error: err }));
            return;
          }
          finalize(
            'failed',
            err && err.message ? err.message : workerErrorFallback,
            workerExtras(failedExtras, null, { error: err })
          );
        },
        () => {
          if (jobs.isCancelRequested(jobId)) {
            finalize('canceled', '', workerExtras(canceledExtras, null, null));
          } else if (!finalized) {
            finalize('failed', exitFallback, workerExtras(failedExtras, null, null));
          }
        }
      );
    } catch (err) {
      finalize(
        'failed',
        err && err.message ? err.message : workerErrorFallback,
        workerExtras(failedExtras, null, { error: err })
      );
      throw err;
    }
    activeWorkerByJobId.set(jobId, worker);
    return { job_id: jobId };
  }

  function startManagedInlineJob({
    kind,
    payload,
    initialExtras = null,
    run,
    completedExtras = null,
    canceledExtras = null,
    failedExtras = null,
    errorCode = 'job_failed'
  }) {
    if (ipcShuttingDown) throw new Error('app_shutting_down');
    const jobId = jobs.startJob(kind, payload);
    jobs.setStatus(jobId, 'running', '', initialExtras || { phase: 'queued' });
    Promise.resolve()
      .then(() => run(jobId))
      .then((result) => {
        jobs.setResult(jobId, result || null);
        jobs.setStatus(jobId, 'completed', '', workerExtras(completedExtras, result, { result }));
      })
      .catch((err) => {
        if (isJobCanceledError(err) || jobs.isCancelRequested(jobId)) {
          jobs.setStatus(jobId, 'canceled', '', workerExtras(canceledExtras, null, { error: err }));
          return;
        }
        const e = normalizeError(err, errorCode);
        jobs.setStatus(jobId, 'failed', `${e.code}:${e.message}`, workerExtras(failedExtras, null, { error: err }));
      });
    return { job_id: jobId };
  }

  ipcMain.handle('app:get-status', async () => {
    const appliedConfig = getAppliedConfig();
    const configSnapshot = buildConfigSnapshot(dataRoot, appliedConfig);
    const savedConfig = loadRuntimeConfig(dataRoot);
    const appliedProfileId = getUpstreamProfileId();
    const savedProfileId = String(savedConfig?.upstream?.profileId || appliedProfileId || 'default');
    const wikiVectorSupport = getWikiVectorSupportStatus(appliedConfig);
    const wikiSearchStatus = await getWikiSearchDiagnostics(dataRoot, appliedConfig).catch((err) => ({
      ready: false,
      reason: 'wiki_search_diagnostics_failed',
      errors: [err?.message || String(err || '')]
    }));
    const embeddingHostTelemetry = typeof getEmbeddingHostTelemetry === 'function'
      ? getEmbeddingHostTelemetry(appliedConfig)
      : null;
    return {
      dataRoot,
      logFile,
      historyStoreMode: historyStore.getStoreMode(),
      historyStorePath: historyStore.getStorePath(),
      lanceEnabled: wikiSearchStatus.ok === true,
      lanceStatus: wikiSearchStatus,
      wikiVectorSupport,
      wikiSearchStatus,
      lanceSearchStatus: wikiSearchStatus,
      searchGeneration: Number(wikiSearchStatus.generation || 0),
      searchTables: wikiSearchStatus.tables || {},
      searchIndices: wikiSearchStatus.indices || {},
      embeddingHostTelemetry,
      searchProjectionHost: typeof getWikiSearchProjectionHostStatus === 'function'
        ? getWikiSearchProjectionHostStatus()
        : null,
      disable_reason: wikiVectorSupport.ok ? '' : String(wikiVectorSupport.errors?.[0] || ''),
      pendingRestart: configSnapshot.restartRequired,
      upstream: {
        appliedBaseUrl: appliedConfig.upstream.baseUrl,
        savedBaseUrl: savedConfig.upstream.baseUrl,
        appliedProfileId,
        savedProfileId,
        appliedTokenConfigured: Boolean(runtimeState?.upstreamTokenConfigured),
        appliedTokenFromSecret: Boolean(runtimeState?.upstreamTokenFromSecret),
        storedTokenExists: hasOpenWebUiToken(dataRoot, savedProfileId),
        tokenFile: tokenFilename(savedProfileId)
      }
    };
  });

  registerSystemIpc({ ipcMain, dataRoot, getAppliedConfig });
  require('./ipc/registerKnowledgeAgingIpc').registerKnowledgeAgingIpc({
    ipcMain, dataRoot, getConfig: getAppliedConfig, ensureInitialized: ensureWikiInitialized
  });
  const knowledgeImports = registerKnowledgeImportIpc({
    ipcMain, dataRoot, getConfig: getAppliedConfig,
    getRuntime: () => buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()),
    onErrorLog,
    dialog, getWindow: (event) => BrowserWindow.fromWebContents(event.sender)
  });

  ipcMain.handle('agentic:open-workspace-in-explorer', async (_event, payload) => {
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const error = await shell.openPath(targetPath);
    if (error) throw new Error(`open_path_failed:${targetPath}:${error}`);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('agentic:open-workspace-in-vscode', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    if (workspace.kind === 'ssh') {
      const target = sshConnections.resolveWorkspaceTarget(workspace);
      await shell.openExternal(vscodeRemoteUri(workspace, target));
      return { ok: true, path: workspace.canonicalRoot };
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const uri = vscodeFileUriForPath(targetPath);
    await shell.openExternal(uri);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('agentic:resolve-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    return {
      ok: true,
      artifact: publicAgenticImageArtifact(artifact),
      dataUrl: agenticImageArtifactDataUrl(artifact)
    };
  });

  ipcMain.handle('agentic:open-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    const error = await shell.openPath(artifact.absolutePath);
    if (error) throw new Error(`open_artifact_failed:${error}`);
    return { ok: true, artifact: publicAgenticImageArtifact(artifact) };
  });

  ipcMain.handle('agentic:reveal-artifact', async (_event, payload) => {
    const artifact = agenticImageArtifactFromPayload(payload);
    shell.showItemInFolder(artifact.absolutePath);
    return { ok: true, artifact: publicAgenticImageArtifact(artifact) };
  });

  ipcMain.handle('agentic:select-workspace', async (event, payload) => {
    const p = asObject(payload);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: asString(p, 'title', 'Select Agentic workspace', 128).trim() || 'Select Agentic workspace',
      buttonLabel: asString(p, 'buttonLabel', 'Select', 64).trim() || 'Select',
      properties: ['openDirectory']
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, workspace: null };
    }
    const workspace = ensureAgenticWorkspace(dataRoot, result.filePaths[0]);
    return {
      canceled: false,
      workspace: publicAgenticWorkspace(workspace)
    };
  });

  ipcMain.handle('agentic:list-workspaces', async () => {
    return {
      ok: true,
      workspaces: listAgenticWorkspaces(dataRoot).map((workspace) => ({
        ...publicAgenticWorkspace(workspace),
        ...(workspace.kind === 'ssh' ? { connectionState: sshConnections.status(workspace.id).state } : {})
      }))
    };
  });

  ipcMain.handle('agentic:read-drafts', (_event, payload) => agenticDrafts.read(asString(payload, 'workspaceId', '', 160)));
  ipcMain.handle('agentic:save-draft', (_event, payload) => agenticDrafts.save(asObject(payload)));

  ipcMain.handle('agentic:list-ssh-targets', async () => ({
    ok: true,
    targets: sshConnections.listTargets()
  }));

  ipcMain.handle('agentic:refresh-ssh-targets', async () => ({
    ok: true,
    targets: sshConnections.refreshTargets()
  }));

  ipcMain.handle('agentic:parse-ssh-quick-connect', async (_event, payload) => {
    const p = asObject(payload);
    const target = sshConnections.resolveTarget({
      quickConnect: asString(p, 'value', '', 1000).trim() || asString(p, 'target', '', 1000).trim()
    });
    return { ok: true, target: targetPublicSshTarget(target) };
  });

  ipcMain.handle('agentic:save-ssh-profile', async (_event, payload) => ({
    ok: true,
    profile: sshConnections.saveProfile(asObject(payload))
  }));

  ipcMain.handle('agentic:delete-ssh-profile', async (_event, payload) => {
    const p = asObject(payload);
    return { ok: sshConnections.deleteProfile(asString(p, 'profileId', '', 200).trim()) };
  });

  ipcMain.handle('agentic:connect-ssh-target', async (_event, payload) => {
    return await sshConnections.connect(asObject(payload));
  });

  ipcMain.handle('agentic:cancel-ssh-connection', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: await sshConnections.cancel(
        asString(p, 'connectionAttemptId', '', 200).trim(),
        asString(p, 'reason', 'user', 200).trim() || 'user'
      )
    };
  });

  ipcMain.handle('agentic:respond-ssh-auth-prompt', async (_event, payload) => ({
    ok: sshConnections.respondAuth(asObject(payload))
  }));

  ipcMain.handle('agentic:trust-ssh-host', async (_event, payload) => ({
    ok: sshConnections.trustHost(asObject(payload))
  }));

  ipcMain.handle('agentic:list-ssh-remote-directory', async (_event, payload) => {
    return await sshConnections.listDirectory(asObject(payload));
  });

  ipcMain.handle('agentic:open-ssh-workspace', async (_event, payload) => {
    const opened = await sshConnections.openWorkspace(asObject(payload));
    return {
      ok: true,
      workspace: {
        ...publicAgenticWorkspace(opened.workspace),
        connectionState: opened.session.state
      },
      connection: opened.session
    };
  });

  ipcMain.handle('agentic:reconnect-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return { ok: true, connection: await sshConnections.reconnect(workspaceId) };
  });

  ipcMain.handle('agentic:disconnect-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return { ok: await sshConnections.disconnect(workspaceId) };
  });

  ipcMain.handle('agentic:delete-ssh-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return { ok: await sshConnections.removeWorkspace(workspaceId) };
  });

  ipcMain.handle('agentic:pin-ssh-workspace', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = pinSshWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim(), p.pinned === true);
    return { ok: true, workspace: publicAgenticWorkspace(workspace) };
  });

  ipcMain.handle('agentic:get-workspace-connection-status', async (_event, payload) => {
    const p = asObject(payload);
    return { ok: true, connection: sshConnections.status(asString(p, 'workspaceId', '', 160).trim()) };
  });

  ipcMain.handle('agentic:get-ssh-connection-log', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: true,
      entries: sshConnections.connectionLog(
        asString(p, 'workspaceId', '', 200).trim() || asString(p, 'connectionAttemptId', '', 200).trim()
      )
    };
  });

  ipcMain.handle('agentic:save-workspace-policy', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    const policy = workspace.kind === 'ssh'
      ? saveSshWorkspacePolicy(dataRoot, workspace.id, asObject(p.policy))
      : saveWorkspacePolicy(workspace.root, asObject(p.policy));
    touchAgenticWorkspace(dataRoot, workspaceId);
    return {
      ok: true,
      workspace: publicAgenticWorkspace({
        ...workspace,
        policy
      })
    };
  });

  ipcMain.handle('agentic:git-status', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await getSshGitStatus({ dataRoot, workspace, backend });
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await getGitStatus(targetPath);
  });

  ipcMain.handle('agentic:git-diff', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await getSshGitDiff({ dataRoot, workspace, backend, options: p });
    }
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await getGitDiff(targetPath, p);
  });

  ipcMain.handle('agentic:git-worktrees', async (_event, payload) => {
    const p = asObject(payload);
    const workspace = getAgenticWorkspace(dataRoot, asString(p, 'workspaceId', '', 160).trim());
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await listSshGitWorktrees({ dataRoot, workspace, backend });
    }
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await listGitWorktrees(targetPath);
  });

  ipcMain.handle('agentic:git-action', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (workspace?.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await runSshGitAction({ dataRoot, workspace, backend, options: p });
    }
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await executeGitAction(targetPath, p, { dataRoot, workspaceId });
  });

  ipcMain.handle('agentic:git-init', async (event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    const targetPath = workspace.kind === 'ssh' ? workspace.rootLabel : agenticWorkspaceRootFromPayload(p);
    const win = BrowserWindow.fromWebContents(event.sender);
    const confirmation = win
      ? await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: ['취소', 'Git 저장소 초기화'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Git 저장소 초기화',
          message: '선택한 workspace에서 git init을 실행할까요?',
          detail: targetPath
        })
      : await dialog.showMessageBox({
          type: 'warning',
          buttons: ['취소', 'Git 저장소 초기화'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Git 저장소 초기화',
          message: '선택한 workspace에서 git init을 실행할까요?',
          detail: targetPath
        });
    if (confirmation.response !== 1) return { ok: false, canceled: true, initialized: false };
    if (workspace.kind === 'ssh') {
      const backend = await sshConnections.createWorkspaceBackend(workspace);
      return await initSshGitRepository({ dataRoot, workspace, backend });
    }
    return await initGitRepository(targetPath, {
      explicit: true,
      confirmation: 'git init'
    });
  });

  ipcMain.handle('agentic:get-tool-config', async () => {
    const cfg = getAppliedConfig();
    const agentic = cfg?.agentic || defaultConfig().agentic;
    let codex: any = { available: false, executable: '', error: '' };
    try { codex = { available: true, executable: resolveCodexExecutable(), error: '',
      sandbox: await require('./agentic/codexWindowsSandbox').inspectCodexWindowsSandbox(dataRoot) }; }
    catch (error) { codex.error = error.message; }
    return {
      ok: true,
      agentic,
      diagnostics: {
        codex,
        terminal: {
          backend: String(agentic?.terminal?.backend || 'local')
        }
      }
    };
  });

  ipcMain.handle('agentic:setup-codex-sandbox', async () => {
    return await require('./agentic/codexWindowsSandbox').inspectCodexWindowsSandbox(dataRoot, true);
  });

  ipcMain.handle('agentic:get-mcp-status', async () => {
    return await getManagedMcpStatus(createMcpClient);
  });

  ipcMain.handle('agentic:list-mcp-installations', async () => {
    return listMcpInstallations(dataRoot, getAppliedConfig());
  });

  ipcMain.handle('agentic:install-mcp-zip', async (_event, payload) => {
    const p = asObject(payload);
    const zipPath = asString(p, 'zipPath', '', 4096).trim() || asString(p, 'zip_path', '', 4096).trim();
    const installed = await installMcpZipPackage(dataRoot, getAppliedConfig(), zipPath);
    // Extraction yields to other IPC requests; preserve settings saved while it was running.
    const snapshot = saveMcpRuntimeConfig(upsertMcpServerConfig(getAppliedConfig(), installed.server));
    const test = await testInstalledMcpServer(snapshot, installed.server);
    return {
      ok: true,
      installation: installed.installation,
      server: installed.server,
      test,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:install-mcp-manifest', async (_event, payload) => {
    const p = asObject(payload);
    const manifest = p.manifest && typeof p.manifest === 'object'
      ? p.manifest
      : asString(p, 'manifestJson', '', 2 * 1024 * 1024).trim() || asString(p, 'manifest_json', '', 2 * 1024 * 1024).trim();
    const installed = installMcpManifestPackage(dataRoot, getAppliedConfig(), manifest);
    const snapshot = saveMcpRuntimeConfig(installed.config);
    const test = await testInstalledMcpServer(snapshot, installed.server);
    return {
      ok: true,
      installation: installed.installation,
      server: installed.server,
      test,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:set-mcp-enabled', async (_event, payload) => {
    const p = asObject(payload);
    const snapshot = saveMcpRuntimeConfig(setMcpEnabledConfig(getAppliedConfig(), p.enabled === true));
    return {
      ok: true,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:save-mcp-server', async (_event, payload) => {
    const p = asObject(payload);
    const server = p.server && typeof p.server === 'object' ? p.server : {};
    const snapshot = saveMcpRuntimeConfig(upsertMcpServerConfig(getAppliedConfig(), server));
    return {
      ok: true,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:set-mcp-server-enabled', async (_event, payload) => {
    const p = asObject(payload);
    const serverId = asString(p, 'serverId', '', 200).trim() || asString(p, 'id', '', 200).trim();
    const snapshot = saveMcpRuntimeConfig(setMcpServerEnabledConfig(getAppliedConfig(), serverId, p.enabled === true));
    return {
      ok: true,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:set-mcp-server-rag-search-enabled', async (_event, payload) => {
    const p = asObject(payload);
    const serverId = asString(p, 'serverId', '', 200).trim() || asString(p, 'id', '', 200).trim();
    const snapshot = saveMcpRuntimeConfig(setMcpServerRagSearchEnabledConfig(
      getAppliedConfig(),
      serverId,
      p.enabled === true
    ));
    return {
      ok: true,
      configSnapshot: snapshot,
      installations: listMcpInstallations(dataRoot, snapshot.applied)
    };
  });

  ipcMain.handle('agentic:remove-mcp-server', async (_event, payload) => {
    const p = asObject(payload);
    const serverId = asString(p, 'serverId', '', 200).trim() || asString(p, 'id', '', 200).trim();
    const removed = removeMcpServerConfig(dataRoot, getAppliedConfig(), serverId);
    const snapshot = saveMcpRuntimeConfig(removed.config, { configureHost: false });
    let cleanupError = '';
    let shutdownFailed = false;
    let packageDirRemains = false;
    try {
      if (typeof configureMcpHost !== 'function') throw new Error('mcp_process_configure_unavailable');
      // The host acknowledges configuration only after the removed server has closed.
      await configureMcpHost(snapshot.applied.agentic);
    } catch (err) {
      shutdownFailed = true;
      cleanupError = String(err?.message || err || 'mcp_server_shutdown_failed');
    }
    if (removed.packageDir) {
      try {
        if (!shutdownFailed) {
          await fs.promises.rm(removed.packageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
      } catch (err) {
        cleanupError = String(err?.message || err || 'mcp_package_cleanup_failed');
      }
      try {
        packageDirRemains = fs.existsSync(removed.packageDir);
      } catch (err) {
        packageDirRemains = true;
        if (!cleanupError) cleanupError = String(err?.message || err || 'mcp_package_cleanup_check_failed');
      }
    }
    const installations = listMcpInstallations(dataRoot, snapshot.applied);
    if (shutdownFailed || packageDirRemains) {
      const message = [
        shutdownFailed
          ? 'MCP server config was removed, but MCP process shutdown could not be confirmed.'
          : 'MCP server config was removed, but the managed package folder remains.',
        removed.packageDir ? `Path: ${removed.packageDir}` : '',
        cleanupError ? `Error: ${cleanupError}` : ''
      ].filter(Boolean).join(' ');
      return {
        ok: false,
        removed: serverId,
        cleanupFailed: packageDirRemains,
        shutdownFailed,
        packageDir: removed.packageDir,
        error: message,
        configSnapshot: snapshot,
        installations
      };
    }
    return {
      ok: true,
      removed: serverId,
      packageDir: removed.packageDir || '',
      configSnapshot: snapshot,
      installations
    };
  });

  ipcMain.handle('agentic:reload-mcp', async (_event, payload) => {
    const p = asObject(payload);
    const cfg = getAppliedConfig();
    return await reloadManagedMcp({
      createMcpClient,
      configureMcpHost,
      agenticConfig: cfg?.agentic || defaultConfig().agentic,
      serverId: asString(p, 'serverId', '', 200).trim()
    });
  });

  ipcMain.handle('agentic:test-mcp-server', async (_event, payload) => {
    const p = asObject(payload);
    const serverId = asString(p, 'serverId', '', 200).trim()
      || String(p.server?.id || '').trim();
    return await testManagedMcpServer(createMcpClient, serverId);
  });

  ipcMain.handle('agentic:list-approvals', async (_event, payload) => {
    const p = asObject(payload);
    return { ok: true, resumableApprovals: [], approvals: listCodexApprovals(dataRoot, asString(p, 'workspaceId', '', 160).trim()) };
  });

  ipcMain.handle('agentic:decide-approval', async (_event, payload) => {
    const p = asObject(payload);
    const approvalId = asString(p, 'approvalId', '', 200).trim();
    if (!approvalId) throw new Error('approval_id_required');
    const approval = decideCodexApproval(dataRoot, approvalId, p.approved === true);
    return { ok: true, approval, continuation: null };
  });

  ipcMain.handle('agentic:resume-run', async (_event, payload) => {
    const p = asObject(payload);
    const approvalId = asString(p, 'approvalId', '', 200).trim();
    const approval = getCodexApproval(dataRoot, approvalId);
    if (!approval || approval.status !== 'approved') throw new Error('approval_not_approved');
    if (p.runId && p.runId !== approval.runId) throw new Error('agentic_approval_run_mismatch');
    const snapshot = desktopAgenticRuns.getSnapshot(approval.runId) || await desktopAgenticRuns.waitForRun(approval.runId);
    return { ...snapshot, ok: true, accepted: true, alreadyResumed: true, runId: approval.runId };
  });

  function interruptedWorkspaceRun(run, at) {
    const reason = 'agentic_run_interrupted';
    return {
      ...run, ok: false, status: 'failed', error: reason, statusDetail: reason, status_detail: reason,
      events: [...(run.events || []), { type: 'run_interrupted', message: reason,
        output: { ok: false, status: 'failed', error: reason }, createdAt: at }],
      completedAt: at, completed_at: at, updatedAt: at, updated_at: at
    };
  }

  ipcMain.handle('agentic:list-runs', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const threadId = asString(p, 'threadId', '', 256).trim();
    const limit = asPositiveInt(p, 'limit', 20, 100);
    const history = await openHistoryById(workspaceId);
    const scopedThreadId = p.threadScoped === true || p.thread_scoped === true ? threadId : '';
    const historyIndex = p.historyIndex === true;
    const page = await history.list({
      ...(history.files.remote ? {} : { workspaceId }),
      threadId: scopedThreadId,
      historyIndex,
      limit
    });
    const activeSnapshots = desktopAgenticRuns.listSnapshots({
      workspaceId,
      ...(scopedThreadId ? { threadId: scopedThreadId } : {})
    });
    const activeRows = historyIndex ? activeSnapshots.map(workspaceRunSummary) : activeSnapshots;
    const activeById = new Map(activeRows.map((run) => [run.runId, run]));
    let runs = page.runs.map((run) => activeById.get(run.runId) || run);
    for (const active of activeRows) {
      if (!runs.some(run => run.runId === active.runId)) runs.unshift(active);
    }
    const hasMore = !historyIndex && (page.hasMore || runs.length > limit);
    if (!historyIndex) runs = runs.slice(0, limit);
    runs = runs.map(run => {
      if (run.status !== 'running' || activeById.has(run.runId)) return run;
      return historyIndex ? { ...run, status: 'failed' } : interruptedWorkspaceRun(run, run.updatedAt || run.completedAt);
    });
    return { ok: true, hasMore, runs, ...(!historyIndex ? { followUps: desktopAgenticFollowUps.snapshot(workspaceId) } : {}) };
  });

  ipcMain.handle('agentic:get-execution-log', async (_event, payload) => {
    const p = asObject(payload);
    const runId = asString(p, 'runId', '', 160).trim();
    if (!runId) throw new Error('run_id_required');
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const history = await openHistoryById(workspaceId);
    const snapshot = desktopAgenticRuns.getSnapshot(runId);
    const run = snapshot?.workspaceId === workspaceId ? snapshot : await history.get(runId, history.files.remote ? {} : { workspaceId });
    return { ok: true, ...readWorkspaceExecutionLog(run, {
      recordId: asString(p, 'recordId', '', 512).trim(),
      after: asNonNegativeInt(p, 'after', 0, Number.MAX_SAFE_INTEGER),
      limit: asPositiveInt(p, 'limit', 100, 200)
    }) };
  });

  ipcMain.handle('agentic:get-run', async (_event, payload) => {
    const p = asObject(payload);
    const runId = asString(p, 'runId', '', 160).trim();
    if (!runId) throw new Error('run_id_required');
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const threadId = asString(p, 'threadId', '', 256).trim();
    const active = desktopAgenticRuns.getSnapshot(runId);
    const scopedActive = active?.workspaceId === workspaceId ? active : null;
    if (scopedActive && threadId && threadId !== scopedActive.threadId) return { ok: true, run: null };
    if (scopedActive && p.includeThreadContext !== true && p.includeAttachments !== true) return { ok: true, run: scopedActive };
    const history = await openHistoryById(workspaceId);
    const run = scopedActive || await history.get(runId, { threadId, ...(history.files.remote ? {} : { workspaceId }) });
    const withCurrentStatus = row => {
      if (row?.status !== 'running') return row;
      const live = desktopAgenticRuns.getSnapshot(row.runId);
      return live?.workspaceId === workspaceId ? live : interruptedWorkspaceRun(row, row.updatedAt || row.completedAt);
    };
    return {
      ok: true,
      run: withCurrentStatus(run),
      ...(p.includeThreadContext === true && run ? { threadRuns: (await history.context(run)).map(withCurrentStatus) } : {}),
      ...(p.includeAttachments === true && run?.workspaceAttachments ? { attachments: await history.getAttachments(runId) } : {})
    };
  });

  async function clearAcceptedAgenticDraft(p, { workspaceId, threadId }, acceptance) {
    if (!p.draftToken) return;
    try {
      await agenticDrafts.accept(workspaceId, threadId, asString(p, 'draftToken', '', 160), asString(p, 'savedDraftToken', '', 160));
    } catch {
      acceptance.draftClearFailed = true;
    }
  }

  async function startAgenticRun(payload, queued = false) {
    if (ipcShuttingDown) throw new Error('app_shutting_down');
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const threadId = asString(p, 'threadId', 'agentic', 256).trim() || 'agentic';
    const scope = { workspaceId, threadId };
    if (!queued && desktopAgenticFollowUps.isStarting(scope)) throw new Error('agentic_follow_up_busy');
    // The runtime budgets the complete model request. Do not reject or clip
    // user instructions here using a separate character limit.
    const rawPrompt = String(p.rawPrompt ?? p.prompt ?? '').trim();
    const agenticCommand = resolveAgenticCommand(rawPrompt);
    const prompt = agenticCommand && (agenticCommand.prompt || agenticCommand.command !== 'review') ? agenticCommand.prompt : rawPrompt;
    const agenticSkillNames = agenticCommand && Array.isArray(agenticCommand.skillNames)
      ? agenticCommand.skillNames
      : [];
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    if (!rawPrompt) throw new Error('prompt_required');
    touchAgenticWorkspace(dataRoot, workspaceId);
    const requestedRunId = asString(p, 'runId', '', 160).trim();
    const runId = /^[A-Za-z0-9_.:-]{1,160}$/.test(requestedRunId)
      ? requestedRunId
      : `agentic_run_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    if (desktopAgenticRuns.getSnapshot(runId)) {
      throw new Error('agentic_run_already_active');
    }
    const requestAttachments = sanitizeAgenticAttachmentList(p.attachments);
    const submittedAttachments = p.submittedAttachments === undefined ? [] : draftAttachments(p.submittedAttachments);
    const hasAttachments = requestAttachments.length || submittedAttachments.length;
    if (agenticCommand?.command === 'plan' && !agenticCommand.prompt && !hasAttachments) throw new Error('prompt_required');
    if (hasAttachments && (clearsCodexGoal(agenticCommand) || (workspace.kind !== 'ssh' && agenticCommand?.command === 'review'))) {
      throw new Error('codex_command_attachments_unsupported: 이 명령을 실행하려면 첨부를 제거하세요.');
    }
    const currentContent = stripAgenticSlashCommandFromContent(
      normalizeAgenticUserContent(p.userContent, rawPrompt)
    );
    const accepted = await startDesktopAgenticExecution({
      workspace,
      queued,
      submittedAttachments,
      requestedModel: asString(p, 'model', '', 256),
      currentContent: Array.isArray(currentContent) ? currentContent : prompt,
      run: {
        ok: true,
        runId,
        workspaceId,
        workspace: publicAgenticWorkspace(workspace),
        threadId,
        status: 'running',
        prompt,
        rawPrompt,
        raw_prompt: rawPrompt,
        attachments: requestAttachments,
        ...(submittedAttachments.length ? { workspaceAttachments: true } : {}),
        ...(agenticCommand ? {
          agenticCommand,
          agentic_command: agenticCommand,
          commandName: agenticCommand.command,
          command_name: agenticCommand.command,
          skillNames: agenticSkillNames,
          skill_names: agenticSkillNames
        } : {})
      },
      agenticCommand,
      longForm: p.longForm === true || p.long_form === true,
      maxSteps: asNonNegativeInt(p, 'maxSteps', 0, Number.MAX_SAFE_INTEGER)
    });
    // The renderer may reload while a local or SSH start request is in flight.
    if (accepted?.accepted) await clearAcceptedAgenticDraft(p, scope, accepted);
    return agenticCommand ? {
      ...accepted,
      agenticCommand,
      agentic_command: agenticCommand
    } : accepted;
  }

  ipcMain.handle('agentic:start-run', (_event, payload) => startAgenticRun(payload));

  ipcMain.handle('agentic:answer-user-input', (_event, payload) => {
    if (ipcShuttingDown) throw new Error('app_shutting_down');
    const p = asObject(payload);
    desktopAgenticRuns.answerUserInput({
      workspaceId: asString(p, 'workspaceId', '', 160).trim(),
      threadId: asString(p, 'threadId', '', 256).trim(),
      runId: asString(p, 'runId', '', 160).trim()
    }, { requestId: asString(p, 'requestId', '', 256), answers: p.answers });
    return { ok: true };
  });

  ipcMain.handle('agentic:follow-ups', async (_event, payload) => {
    if (ipcShuttingDown) throw new Error('app_shutting_down');
    const p = asObject(payload);
    const scope = {
      workspaceId: asString(p, 'workspaceId', '', 160).trim(),
      threadId: asString(p, 'threadId', '', 256).trim(),
      runId: asString(p, 'runId', '', 160).trim()
    };
    if (!scope.workspaceId || !scope.threadId) throw new Error('agentic_follow_up_scope_required');
    const acceptance: any = { ok: true };
    if (p.action === 'queue' || p.action === 'steer') {
      const rawPrompt = String(p.rawPrompt ?? p.prompt ?? '').trim();
      if (!rawPrompt) throw new Error('prompt_required');
      const submittedAttachments = p.submittedAttachments === undefined ? [] : draftAttachments(p.submittedAttachments);
      const input = {
        rawPrompt,
        userContent: normalizeAgenticUserContent(p.userContent, rawPrompt),
        attachments: sanitizeAgenticAttachmentList(p.attachments),
        submittedAttachments
      };
      const canSteer = !resolveAgenticCommand(rawPrompt, { infer: false });
      if (p.action === 'queue') acceptance.id = desktopAgenticFollowUps.enqueue(scope, input, canSteer);
      else {
        if (!canSteer) throw new Error('agentic_steer_requires_new_run');
        await steerAgenticRun(scope, input);
      }
      await clearAcceptedAgenticDraft(p, scope, acceptance);
    } else if (['remove', 'resume', 'steer-queued'].includes(p.action)) {
      await desktopAgenticFollowUps.change(scope, p.action, asString(p, 'id', '', 160).trim());
    } else throw new Error('agentic_follow_up_action_unknown');
    return { ...acceptance, followUps: desktopAgenticFollowUps.snapshot(scope.workspaceId) };
  });

  ipcMain.handle('agentic:cancel-run', async (_event, payload) => {
    const p = asObject(payload);
    const runId = asString(p, 'runId', '', 160).trim();
    if (!runId) return { ok: false, reason: 'run_id_required' };
    if (desktopAgenticRuns.getSnapshot(runId)) {
      const result = await desktopAgenticRuns.cancel(
        runId,
        asString(p, 'reason', 'renderer_canceled', 128).trim() || 'renderer_canceled'
      );
      return ['cancelled', 'cancelling'].includes(String(result?.status || ''))
        ? { ...result, ok: true }
        : result;
    }
    return { ok: false, runId, reason: 'no_active_run' };
  });

  ipcMain.handle('agentic:list-processes', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: true,
      processes: listProcesses(dataRoot, asString(p, 'workspaceId', '', 160).trim())
    };
  });

  ipcMain.handle('agentic:get-process', async (_event, payload) => {
    const p = asObject(payload);
    const processId = asString(p, 'processId', '', 200).trim();
    if (!processId) throw new Error('process_id_required');
    return {
      ok: true,
      process: getProcess(dataRoot, processId),
      logs: processLogs(dataRoot, processId, p.limit),
      notifications: processNotifications(dataRoot, processId, p.limit)
    };
  });

  ipcMain.handle('agentic:kill-process', async (_event, payload) => {
    const p = asObject(payload);
    const processId = asString(p, 'processId', '', 200).trim();
    if (!processId) throw new Error('process_id_required');
    return killProcess(dataRoot, processId);
  });

  ipcMain.handle('agentic:list-composer-skills', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    return {
      skills: listSkills({ dataRoot, workspaceRoot: workspace.kind === 'ssh' ? '' : workspace.root }).map((skill) => ({
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin
      }))
    };
  });

  ipcMain.handle('agentic:list-skills', async () => {
    const usage = loadSkillUsage(dataRoot);
    return {
      skills: listManageableSkills(dataRoot).map((skill) => ({
        id: skill.id,
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin,
        enabled: skill.enabled,
        editable: skill.editable,
        deletable: skill.deletable,
        hasReferences: skill.hasReferences,
        packId: skill.packId || '',
        usage: usage[skill.name] || null,
        pinned: usage[skill.name]?.pinned === true,
        relativeDir: skill.relativeDir
      }))
    };
  });

  ipcMain.handle('agentic:list-skill-packs', async () => {
    return {
      ok: true,
      packs: listSkillPacks(dataRoot)
    };
  });

  ipcMain.handle('agentic:install-superpowers-skill-pack', async () => {
    const installed = installSuperpowersSkillPack(dataRoot);
    return {
      ...installed,
      packs: listSkillPacks(dataRoot)
    };
  });

  ipcMain.handle('agentic:validate-skill', async (_event, payload) => {
    const p = asObject(payload);
    const cfg = getAppliedConfig();
    return validateSkillContent(asString(p, 'content', '', 500000), cfg?.agentic?.skills || {});
  });

  ipcMain.handle('agentic:get-skill', async (_event, payload) => {
    const p = asObject(payload);
    const skill = readSkillContent({
      dataRoot,
      name: asString(p, 'name', '', 128),
      origin: asString(p, 'origin', '', 32),
      relativePath: asString(p, 'relativePath', '', 512),
      includeExternal: false,
      includeDisabled: true
    });
    return {
      skill: {
        id: skill.id,
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin,
        enabled: skill.enabled,
        editable: skill.editable,
        deletable: skill.deletable,
        hasReferences: skill.hasReferences,
        packId: skill.packId || '',
        relativePath: skill.relativePath,
        content: skill.content
      }
    };
  });

  ipcMain.handle('agentic:save-skill', async (_event, payload) => {
    const p = asObject(payload);
    const cfg = getAppliedConfig();
    const skill = saveUserSkill(dataRoot, {
      name: asString(p, 'name', '', 128),
      content: asString(p, 'content', '', 500000),
      overwrite: p.overwrite === true,
      validation: cfg?.agentic?.skills || {}
    });
    return {
      ok: true,
      skill: {
        id: skill.id,
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin,
        enabled: skill.enabled,
        editable: skill.editable,
        deletable: skill.deletable,
        hasReferences: skill.hasReferences,
        packId: skill.packId || '',
        content: skill.content
      }
    };
  });

  ipcMain.handle('agentic:import-skill-folder', async (_event, payload) => {
    const p = asObject(payload);
    const skill = importSkillFolder(dataRoot, {
      sourceDir: asString(p, 'sourceDir', '', 8192),
      name: asString(p, 'name', '', 128),
      overwrite: p.overwrite === true
    });
    return {
      ok: true,
      skill: {
        id: skill.id,
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin,
        enabled: skill.enabled,
        editable: skill.editable,
        deletable: skill.deletable,
        hasReferences: skill.hasReferences,
        packId: skill.packId || ''
      }
    };
  });

  ipcMain.handle('agentic:delete-skill', async (_event, payload) => {
    const p = asObject(payload);
    return deleteUserSkill(dataRoot, asString(p, 'name', '', 128));
  });

  ipcMain.handle('agentic:set-skill-pinned', async (_event, payload) => {
    const p = asObject(payload);
    const usage = setSkillPinned(dataRoot, asString(p, 'name', '', 128), p.pinned === true);
    return { ok: true, usage };
  });

  ipcMain.handle('agentic:list-skill-files', async (_event, payload) => {
    const p = asObject(payload);
    return {
      ok: true,
      files: listSkillFiles(dataRoot, asString(p, 'name', '', 128))
    };
  });

  ipcMain.handle('agentic:write-skill-file', async (_event, payload) => {
    const p = asObject(payload);
    const cfg = getAppliedConfig();
    return writeSkillSupportingFile(dataRoot, {
      name: asString(p, 'name', '', 128),
      filePath: asString(p, 'filePath', '', 512),
      fileContent: asString(p, 'fileContent', '', 500000),
      allowedSubdirs: cfg?.agentic?.skills?.allowedSubdirs || undefined,
      maxSkillBytes: cfg?.agentic?.skills?.maxSkillBytes || undefined
    });
  });

  ipcMain.handle('agentic:remove-skill-file', async (_event, payload) => {
    const p = asObject(payload);
    const cfg = getAppliedConfig();
    return removeSkillSupportingFile(dataRoot, {
      name: asString(p, 'name', '', 128),
      filePath: asString(p, 'filePath', '', 512),
      allowedSubdirs: cfg?.agentic?.skills?.allowedSubdirs || undefined
    });
  });

  ipcMain.handle('agentic:set-builtin-skill-enabled', async (_event, payload) => {
    const p = asObject(payload);
    const skill = setBuiltinSkillEnabled(dataRoot, asString(p, 'name', '', 128), p.enabled === true);
    return {
      ok: true,
      skill: {
        id: skill.id,
        name: skill.name,
        title: skill.title,
        description: skill.description,
        origin: skill.origin,
        enabled: skill.enabled,
        editable: skill.editable,
        deletable: skill.deletable,
        hasReferences: skill.hasReferences,
        packId: skill.packId || ''
      }
    };
  });

  ipcMain.handle('attachment:save-chat-image', async (_event, payload) => {
    return saveChatAttachment(dataRoot, asObject(payload));
  });

  ipcMain.handle('attachment:read-chat-image-data-url', async (_event, payload) => {
    return readChatAttachmentDataUrl(dataRoot, asObject(payload));
  });

  ipcMain.handle('config:get', async () => {
    return buildConfigSnapshot(dataRoot, getAppliedConfig());
  });

  ipcMain.handle('config:save', async (_event, payload) => {
    const p = asObject(payload);
    const candidateConfig = normalizeRuntimeConfig(asObject(p.config));
    const baseUrl = candidateConfig.upstream.baseUrl;
    const address = upstreamAddressKey(baseUrl);
    // Keep legacy invalid URLs loadable and editable until the user replaces or clears them.
    if (baseUrl !== getAppliedConfig()?.upstream?.baseUrl && baseUrl !== '' && !address) {
      throw new Error('invalid_config: upstream.baseUrl must be an HTTP(S) URL without credentials, query, or fragment');
    }
    if (shouldResetEmbeddingHostForConfigSave(getAppliedConfig(), candidateConfig)) {
      resetEmbeddingHost('embedding_config_saved');
    }
    const deviceProbe = await settleSavedEmbeddingDevice(candidateConfig);
    let token = '';
    if (address && address !== upstreamAddressKey(getAppliedConfig().upstream?.baseUrl)) {
      deviceProbe.config.upstream.profileId = upstreamAddressProfileId(address);
      token = asString(asObject(p.upstreamConnection), 'token', '', 32768).trim();
    }
    const persistConfig = () => saveRuntimeConfig(dataRoot, deviceProbe.config);
    const savedConfig = token
      ? saveOpenWebUiTokenWithConfig(dataRoot, deviceProbe.config.upstream.profileId, token, persistConfig)
      : persistConfig();
    if (deviceProbe.probed && deviceProbe.runtimeDevice === 'cpu') {
      resetEmbeddingHost('embedding_device_fallback_cpu');
    }
    applyHotReloadConfig(runtimeState, dataRoot, savedConfig);
    void configureMcpAfterSave(savedConfig, configureMcpHost);
    const snapshot: any = buildConfigSnapshot(dataRoot, getAppliedConfig());
    if (deviceProbe.probed) {
      snapshot.embeddingDeviceProbe = {
        probed: true,
        runtimeDevice: deviceProbe.runtimeDevice,
        fallbackReason: deviceProbe.fallbackReason
      };
    }
    return snapshot;
  });

  ipcMain.handle('upstream:token-meta', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    return buildTokenMeta(dataRoot, profileId);
  });

  ipcMain.handle('upstream:save-token', async (_event, payload) => {
    const p = asObject(payload);
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    const token = asString(p, 'token', '', 32768);
    if (!token) {
      throw new Error('token_required');
    }
    saveOpenWebUiToken(dataRoot, profileId, token);
    refreshRuntimeTokenState(runtimeState, dataRoot, profileId);
    return { ok: true, ...buildTokenMeta(dataRoot, profileId) };
  });

  ipcMain.handle('provider:prepare-rag-chat', async (_event, payload) => {
    const body = normalizeDesktopChatRequest(asObject(payload), {
      ragEnabled: getAppliedConfig()?.rag?.enabledDefault ?? true,
      docTopK: getAppliedConfig()?.rag?.docTopKDefault ?? 25
    });
    const metadata = asObject(body.metadata);
    const ragInput = asObject(metadata.rag);
    const agenticInput = asObject(metadata.agentic);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length) {
      throw new Error('invalid_payload:messages_required');
    }

    const ragEnabled = hasPayloadKey(ragInput, 'enabled')
      ? Boolean(ragInput.enabled)
      : Boolean(getAppliedConfig()?.rag?.enabledDefault ?? true);
    const agenticEnabled = agenticInput.enabled === true;
    if (!ragEnabled || agenticEnabled) {
      return { ok: true, skipped: true, messages, ragTrace: null };
    }

    const clientRequestId =
      asString(body, 'clientRequestId', '', 128) ||
      asString(metadata, 'client_request_id', '', 128) ||
      `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const lastUserMessage = [...messages].reverse().find((m) => m?.role === 'user');
    const queryForRetrieval = extractTextContent(lastUserMessage?.content).trim();
    const appliedConfig = getAppliedConfig();
    const upstreamConfig = buildRagWorkerUpstreamConfig();
    const controller = new AbortController();
    const requestState = { controller, reader: null };
    activeChatRequestById.set(clientRequestId, requestState);

    try {
      const result: any = await runRagWorkerForPrepare(
        {
          dataRoot,
          queryForRetrieval,
          safeDocTopK: resolveSafeDocTopK(ragInput),
          ragConfig: appliedConfig?.rag || {},
          agenticConfig: appliedConfig?.agentic || {},
          wikiConfig: appliedConfig?.wiki || {},
          upstreamConfig,
          contextError: normalizeRagContextError(ragInput),
          modelProfile: resolveOpenAiModelProfile(
            body.model || upstreamConfig.model,
            upstreamConfig.modelMeta,
            upstreamConfig.modelOverrides
          ),
          requestBody: body,
          reserveContinuationProtocol: true,
          model: body.model || upstreamConfig.model,
          stream: body.stream,
          messages,
          budgets: {
            contextMaxCharsTotal: Number(appliedConfig?.rag?.contextMaxCharsTotal || 64000),
            contextDocsMaxChars: Number(appliedConfig?.rag?.contextDocsMaxChars || 52000)
          }
        },
        controller.signal,
        { createMcpClient }
      );
      if (result?.error) {
        throw Object.assign(new Error(result.error.message), result.error);
      }
      return {
        ok: true,
        skipped: false,
        messages: Array.isArray(result?.messages) ? result.messages : messages,
        ragTrace: result?.ragTrace && typeof result.ragTrace === 'object' ? result.ragTrace : {},
        docHits: Array.isArray(result?.docHits) ? result.docHits : []
      };
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        const reason = String(controller.signal.reason || err?.message || 'rag_prepare_aborted').trim() || 'rag_prepare_aborted';
        const abortErr = new Error(`chat_aborted:${reason}`);
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw err;
    } finally {
      if (activeChatRequestById.get(clientRequestId) === requestState) {
        activeChatRequestById.delete(clientRequestId);
      }
    }
  });

  ipcMain.handle('provider:test-chat', async (event, payload) => {
    const body = normalizeDesktopChatRequest(asObject(payload), {
      ragEnabled: getAppliedConfig()?.rag?.enabledDefault ?? true,
      docTopK: getAppliedConfig()?.rag?.docTopKDefault ?? 25
    });
    const streamRequestId = asString(body, 'streamRequestId', '', 128);
    const metadata = asObject(body.metadata);
    const clientRequestId =
      asString(body, 'clientRequestId', '', 128) ||
      asString(metadata, 'client_request_id', '', 128) ||
      `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const requestBody = { ...body };
    delete requestBody.streamRequestId;
    delete requestBody.clientRequestId;
    const metadataInput = asObject(requestBody.metadata);
    const agenticInput = asObject(metadataInput.agentic);
    const ragInput = asObject(metadataInput.rag);
    requestBody.metadata = { ...metadataInput };
    if (hasPayloadKey(metadataInput, 'rag')) {
      requestBody.metadata.rag = { ...ragInput };
    }
    if (agenticInput.enabled === true) {
      requestBody.metadata.agentic = {
        ...agenticInput,
        enabled: true
      };
    } else if (Object.keys(agenticInput).length > 0) {
      requestBody.metadata.agentic = {
        ...agenticInput,
        enabled: false
      };
    }
    const controller = new AbortController();
    const requestState = { controller, reader: null };
    activeChatRequestById.set(clientRequestId, requestState);

    try {
      const resp = await chatService.request(requestBody, { signal: controller.signal });
      const ragTrace = decodeRagTraceHeader(resp.headers.get('x-rag-trace'));

      if (!requestBody.stream) {
        return {
          status: resp.status,
          body: await resp.json(),
          ragTrace
        };
      }

      if (!resp.ok || !resp.body) {
        const text = await resp.text();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { error: { message: text || 'stream_error' } };
        }
        return {
          status: resp.status,
          body: parsed,
          ragTrace
        };
      }
      if (streamRequestId && ragTrace) {
        event.sender.send('provider:chat-stream', { streamRequestId, ragTrace });
      }

      const reader = resp.body.getReader();
      requestState.reader = reader;
      const decoder = new TextDecoder();
      let ssePreview = '';
      let sseTruncated = false;
      let streamBytes = 0;
      let carry = '';
      let doneSent = false;
      let streamError: any = null;
      const appendStreamPreview = (chunkText) => {
        if (!chunkText) return;
        streamBytes += Buffer.byteLength(chunkText, 'utf8');
        if (ssePreview.length < STREAM_RETURN_PREVIEW_CHARS) {
          const remaining = STREAM_RETURN_PREVIEW_CHARS - ssePreview.length;
          ssePreview += chunkText.slice(0, remaining);
          if (chunkText.length > remaining) sseTruncated = true;
        } else {
          sseTruncated = true;
        }
      };
      const consumeFrame = (frame) => {
        if (doneSent || streamError) return;
        const data = extractSseDataLines(frame).join('\n').trim();
        if (!data) return;
        if (data === '[DONE]') {
          doneSent = true;
          if (streamRequestId) event.sender.send('provider:chat-stream', { streamRequestId, done: true });
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(data);
        } catch {
          streamError = { message: 'invalid_sse_frame', type: 'api_error', code: 'invalid_sse_frame' };
          return;
        }
        if (parsed?.error) {
          streamError = {
            message: String(parsed.error.message || (typeof parsed.error === 'string' ? parsed.error : 'Provider stream failed')),
            type: parsed.error.type || 'api_error',
            code: parsed.error.code || 'provider_stream_error'
          };
          return;
        }
        if (!streamRequestId) return;
        const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
        if (agentic) event.sender.send('provider:chat-stream', { streamRequestId, agentic });
        const deltaParts = streamDeltaParts(parsed);
        if (deltaParts.reasoning) event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
        if (deltaParts.content) event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
      };
      while (!doneSent && !streamError) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunkText = decoder.decode(value, { stream: true });
        appendStreamPreview(chunkText);
        carry += chunkText;

        const shifted = shiftSseFrames(carry);
        carry = shifted.remaining;
        for (const frame of shifted.frames) consumeFrame(frame);
      }
      const flushedText = decoder.decode();
      appendStreamPreview(flushedText);
      carry += flushedText;
      const flushed = shiftSseFrames(carry);
      carry = flushed.remaining;
      for (const frame of flushed.frames) consumeFrame(frame);
      if (carry.trim()) consumeFrame(carry);
      if (!doneSent && !streamError) {
        streamError = { message: 'Provider stream ended before completion', type: 'api_error', code: 'provider_stream_terminated' };
      }
      try {
        await reader.cancel(streamError ? 'provider_stream_error' : 'sse_done');
      } catch {
        // The socket may already be closed after the terminal frame.
      }
      if (streamError && streamRequestId) {
        event.sender.send('provider:chat-stream', { streamRequestId, error: streamError.message, done: true });
      }
      return {
        status: streamError ? (streamError.code === 'upstream_timeout' ? 504 : 502) : resp.status,
        ...(streamError ? { body: { error: streamError } } : {}),
        sse: ssePreview, sseTruncated, streamBytes, ragTrace
      };
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        if (streamRequestId) {
          event.sender.send('provider:chat-stream', {
            streamRequestId,
            done: true,
            canceled: true
          });
        }
        const reason = String(controller.signal.reason || 'chat_aborted').trim() || 'chat_aborted';
        const abortErr = new Error(`chat_aborted:${reason}`);
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const message = llmTransportErrorMessage(err, 'provider_fetch_failed');
      if (streamRequestId) {
        event.sender.send('provider:chat-stream', {
          streamRequestId,
          error: message,
          done: true
        });
      }
      return {
        status: 0,
        body: {
          error: {
            message: `Provider fetch failed: ${message}`,
            type: 'api_error',
            param: null,
            code: 'provider_fetch_failed'
          }
        },
        ragTrace: null
      };
    } finally {
      activeChatRequestById.delete(clientRequestId);
    }
  });

  ipcMain.handle('provider:abort-chat', async (_event, payload) => {
    const p = asObject(payload);
    const clientRequestId = asString(p, 'clientRequestId', '', 128);
    const reason = asString(p, 'reason', 'renderer_canceled', 128) || 'renderer_canceled';
    const requestState = activeChatRequestById.get(clientRequestId);
    if (!requestState) return { ok: false };
    if (!requestState.controller.signal.aborted) {
      requestState.controller.abort(reason);
    }
    if (requestState.reader && typeof requestState.reader.cancel === 'function') {
      try {
        await requestState.reader.cancel(reason);
      } catch {
        // Best-effort: the fetch abort above is the primary stop signal.
      }
    }
    return { ok: true };
  });

  ipcMain.handle('provider:list-models', async (_event, payload) => {
    const p = asObject(payload);
    const draft = p.draft === true;
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    const appliedBaseUrl = String(config?.upstream?.baseUrl || '').trim();
    const baseUrl = asString(p, 'baseUrl', appliedBaseUrl, 8192).trim();
    const explicitToken = asString(p, 'token', '', 32768).trim();
    const explicitApiPaths = asObject(p.apiPaths);
    const apiPaths = Object.keys(explicitApiPaths).length ? explicitApiPaths : config?.apiPaths;
    const fallbackModels = draft ? [] : fallbackModelCatalog(config?.upstream?.model);
    const address = upstreamAddressKey(baseUrl);

    if (!baseUrl || (draft && !address)) {
      return {
        models: fallbackModels,
        sourceUrl: '',
        fallbackReason: 'missing',
        error: ''
      };
    }

    const matchesApplied = (address && address === upstreamAddressKey(appliedBaseUrl)) || (!draft && baseUrl === appliedBaseUrl);
    let token = explicitToken;
    if (!token && matchesApplied) {
      token = profileId === getUpstreamProfileId() ? getUpstreamToken() : loadOpenWebUiToken(dataRoot, profileId);
    } else if (!token && draft) {
      token = loadOpenWebUiToken(dataRoot, upstreamAddressProfileId(address));
    }
    try {
      const result = await fetchModelCatalog({
        baseUrl,
        token,
        timeoutMs: draft ? 8000 : config.upstream.timeoutMs,
        signal: draft ? AbortSignal.timeout(8000) : undefined,
        apiPaths
      });

      return {
        models: result.models.length ? result.models : fallbackModels,
        sourceUrl: result.models.length ? result.sourceUrl : '',
        fallbackReason: result.models.length ? '' : 'model_catalog_empty',
        error: ''
      };
    } catch (err) {
      return {
        models: fallbackModels,
        sourceUrl: '',
        fallbackReason: 'model_catalog_fetch_failed',
        authRequired: err?.status === 401 || err?.status === 403,
        error: draft ? 'model_catalog_fetch_failed' : String(err?.message || err || 'model_catalog_fetch_failed')
      };
    }
  });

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

  function ensureWikiInitialized() {
    return { ok: true, initialized: true, lifecycle: 'app_startup' };
  }

  ipcMain.handle('wiki:init', async () => {
    return ensureWikiInitialized();
  });

  ipcMain.handle('wiki:stats', async () => {
    ensureWikiInitialized();
    const appliedConfig = getAppliedConfig();
    const wikiSearchStatus = await getWikiSearchDiagnostics(dataRoot, appliedConfig).catch((err) => ({
      ready: false,
      reason: 'wiki_search_diagnostics_failed',
      errors: [err?.message || String(err || '')]
    }));
    return {
      ...wikiStats(dataRoot, appliedConfig),
      wikiSearchStatus,
      embeddingHostTelemetry: typeof getEmbeddingHostTelemetry === 'function'
        ? getEmbeddingHostTelemetry(appliedConfig)
        : null,
      searchProjectionHost: typeof getWikiSearchProjectionHostStatus === 'function'
        ? getWikiSearchProjectionHostStatus()
        : null
    };
  });

  ipcMain.handle('wiki:list-docs', async (_event, payload) => {
    const p = asObject(payload);
    const offsetKey = hasPayloadKey(p, 'offset') ? 'offset' : hasPayloadKey(p, 'pageOffset') ? 'pageOffset' : 'page_offset';
    ensureWikiInitialized();
    return listWikiDocs(dataRoot, {
      layer: asString(p, 'layer', '', 64).trim(),
      type: asString(p, 'type', '', 64).trim(),
      status: asString(p, 'status', '', 64).trim(),
      query: asString(p, 'query', '', 512).trim(),
      searchScope: asString(p, 'searchScope', 'all', 64).trim() || 'all',
      category: asString(p, 'category', '', 128).trim(),
      tag: asString(p, 'tag', '', 128).trim(),
      sourceFilter: asString(p, 'sourceFilter', '', 64).trim(),
      sortMode: asString(p, 'sortMode', '', 64).trim(),
      sortDirection: asString(p, 'sortDirection', '', 16).trim(),
      parentPath: asString(p, 'parentPath', '', 1024).trim(),
      paths: hasPayloadKey(p, 'paths') ? asStringArray(p, 'paths', 2000, 1024) : undefined,
      limit: asPositiveInt(p, 'limit', 500, WIKI_LIST_DOCS_LIMIT_MAX),
      offset: asNonNegativeInt(p, offsetKey, 0, WIKI_LIST_DOCS_LIMIT_MAX),
      includeBody: asBoolean(p, 'includeBody', false)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-folders', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiFolders(dataRoot, {
      layer: asString(p, 'layer', '', 64).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-tree-children', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiTreeChildren(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      parentPath: asString(p, 'parentPath', '', 1024).trim() || asString(p, 'path', '', 1024).trim(),
      status: asString(p, 'status', 'active', 64).trim() || 'active',
      pageLimit: asPositiveInt(p, 'pageLimit', 300, WIKI_LIST_DOCS_LIMIT_MAX),
      pageOffset: asNonNegativeInt(p, hasPayloadKey(p, 'pageOffset') ? 'pageOffset' : 'page_offset', 0, WIKI_LIST_DOCS_LIMIT_MAX),
      includeBody: asBoolean(p, 'includeBody', false)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:create-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return createWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:rename-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return renameWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      oldPath: asString(p, 'oldPath', '', 1024).trim(),
      newPath: asString(p, 'newPath', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig(), buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()));
  });

  ipcMain.handle('wiki:move-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return moveWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim(),
      oldPath: asString(p, 'oldPath', '', 1024).trim(),
      targetParentPath: asString(p, 'targetParentPath', '', 1024).trim() || asString(p, 'targetParent', '', 1024).trim(),
      targetFolder: asString(p, 'targetFolder', '', 1024).trim(),
      newPath: asString(p, 'newPath', '', 1024).trim(),
      name: asString(p, 'name', '', 256).trim()
    }, getAppliedConfig(), buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()));
  });

  ipcMain.handle('wiki:reorder-folders', async (_event, payload) => {
    const p = asObject(payload);
    if (!Array.isArray(p.paths) || p.paths.length > 2000) throw new Error('wiki_folder_order_invalid');
    const paths = p.paths.map((value) => asString({ path: value }, 'path', '', 1024).trim());
    ensureWikiInitialized();
    return reorderWikiFolders(dataRoot, { paths }, getAppliedConfig());
  });

  ipcMain.handle('wiki:delete-folder', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return deleteWikiFolder(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      path: asString(p, 'path', '', 1024).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:get-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    return getWikiDoc(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:create-doc', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const input: any = {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      type: asString(p, 'type', 'concept', 64).trim() || 'concept',
      path: asString(p, 'path', '', 1024).trim(),
      category: asString(p, 'category', '', 128).trim(),
      sortOrder: hasPayloadKey(p, 'sortOrder')
        ? asNonNegativeInt(p, 'sortOrder', 0, 100000)
        : asNonNegativeInt(p, 'sort_order', 0, 100000),
      title: asString(p, 'title', '', 512).trim(),
      summary: asString(p, 'summary', '', 4096),
      bodyMarkdown: asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024),
      tags: asStringArray(p, 'tags', 32, 128) || [],
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      sourceRevision: asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000),
      sourceHash: asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim(),
      managementMode: asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim() || 'hybrid',
      editOrigin: asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim() || 'human',
      changeSummary: asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim() || 'create'
    };
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      input.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      input.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      input.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return createWikiDoc(dataRoot, input, getAppliedConfig());
  });

  ipcMain.handle('wiki:update-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const patch: any = {};
    if (hasPayloadKey(p, 'title')) patch.title = asString(p, 'title', '', 512).trim();
    if (hasPayloadKey(p, 'summary')) patch.summary = asString(p, 'summary', '', 4096);
    if (hasPayloadKey(p, 'bodyMarkdown') || hasPayloadKey(p, 'body_markdown')) {
      patch.bodyMarkdown = hasPayloadKey(p, 'bodyMarkdown')
        ? asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024)
        : asString(p, 'body_markdown', '', 2 * 1024 * 1024);
    }
    if (hasPayloadKey(p, 'tags')) patch.tags = asStringArray(p, 'tags', 32, 128) || [];
    if (hasPayloadKey(p, 'status')) patch.status = asString(p, 'status', '', 64).trim();
    if (hasPayloadKey(p, 'sourcePath') || hasPayloadKey(p, 'source_path')) {
      patch.sourcePath = asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'sourceRevision') || hasPayloadKey(p, 'source_revision')) {
      patch.sourceRevision = asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000);
    }
    if (hasPayloadKey(p, 'sourceHash') || hasPayloadKey(p, 'source_hash')) {
      patch.sourceHash = asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'type')) patch.type = asString(p, 'type', '', 64).trim();
    if (hasPayloadKey(p, 'category')) patch.category = asString(p, 'category', '', 128).trim();
    if (hasPayloadKey(p, 'sortOrder')) {
      patch.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      patch.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    if (hasPayloadKey(p, 'managementMode') || hasPayloadKey(p, 'management_mode')) {
      patch.managementMode = asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim();
    }
    if (hasPayloadKey(p, 'editOrigin') || hasPayloadKey(p, 'edit_origin')) {
      patch.editOrigin = asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim();
    }
    if (hasPayloadKey(p, 'changeSummary') || hasPayloadKey(p, 'change_summary')) {
      patch.changeSummary = asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedRevision') || hasPayloadKey(p, 'expected_revision')) {
      patch.expectedRevision = hasPayloadKey(p, 'expectedRevision')
        ? asPositiveInt(p, 'expectedRevision', 0, 1000000)
        : asPositiveInt(p, 'expected_revision', 0, 1000000);
    }
    if (hasPayloadKey(p, 'baseContentHash') || hasPayloadKey(p, 'base_content_hash')) {
      patch.baseContentHash = asString(p, 'baseContentHash', '', 128).trim() || asString(p, 'base_content_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'expectedPath') || hasPayloadKey(p, 'expected_path')) {
      patch.expectedPath = asString(p, 'expectedPath', '', 1024).trim() || asString(p, 'expected_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      patch.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      patch.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      patch.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return updateWikiDoc(dataRoot, id, patch, getAppliedConfig(), buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()));
  });

  ipcMain.handle('wiki:move-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const input: any = {
      newPath: asString(p, 'newPath', '', 1024).trim(),
      title: asString(p, 'title', '', 512).trim(),
      type: asString(p, 'type', '', 64).trim(),
      category: asString(p, 'category', '', 128).trim()
    };
    if (hasPayloadKey(p, 'sortOrder')) {
      input.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      input.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    return moveWikiDoc(dataRoot, id, input, getAppliedConfig(),buildKnowledgeRuntime(getAppliedConfig(),getUpstreamToken()));
  });

  ipcMain.handle('wiki:move-and-update-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    const input: any = {};
    if (hasPayloadKey(p, 'newPath') || hasPayloadKey(p, 'new_path')) {
      input.newPath = asString(p, 'newPath', '', 1024).trim() || asString(p, 'new_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedPath') || hasPayloadKey(p, 'expected_path')) {
      input.expectedPath = asString(p, 'expectedPath', '', 1024).trim() || asString(p, 'expected_path', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'expectedRevision') || hasPayloadKey(p, 'expected_revision')) {
      input.expectedRevision = hasPayloadKey(p, 'expectedRevision')
        ? asPositiveInt(p, 'expectedRevision', 0, 1000000)
        : asPositiveInt(p, 'expected_revision', 0, 1000000);
    }
    if (hasPayloadKey(p, 'baseContentHash') || hasPayloadKey(p, 'base_content_hash')) {
      input.baseContentHash = asString(p, 'baseContentHash', '', 128).trim() || asString(p, 'base_content_hash', '', 128).trim();
    }
    if (hasPayloadKey(p, 'title')) input.title = asString(p, 'title', '', 512).trim();
    if (hasPayloadKey(p, 'summary')) input.summary = asString(p, 'summary', '', 4096);
    if (hasPayloadKey(p, 'bodyMarkdown') || hasPayloadKey(p, 'body_markdown')) {
      input.bodyMarkdown = hasPayloadKey(p, 'bodyMarkdown')
        ? asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024)
        : asString(p, 'body_markdown', '', 2 * 1024 * 1024);
    }
    if (hasPayloadKey(p, 'tags')) input.tags = asStringArray(p, 'tags', 32, 128) || [];
    if (hasPayloadKey(p, 'status')) input.status = asString(p, 'status', '', 64).trim();
    if (hasPayloadKey(p, 'type')) input.type = asString(p, 'type', '', 64).trim();
    if (hasPayloadKey(p, 'category')) input.category = asString(p, 'category', '', 128).trim();
    if (hasPayloadKey(p, 'sortOrder')) {
      input.sortOrder = asNonNegativeInt(p, 'sortOrder', 0, 100000);
    } else if (hasPayloadKey(p, 'sort_order')) {
      input.sort_order = asNonNegativeInt(p, 'sort_order', 0, 100000);
    }
    if (hasPayloadKey(p, 'managementMode') || hasPayloadKey(p, 'management_mode')) {
      input.managementMode = asString(p, 'managementMode', '', 64).trim() || asString(p, 'management_mode', '', 64).trim();
    }
    if (hasPayloadKey(p, 'editOrigin') || hasPayloadKey(p, 'edit_origin')) {
      input.editOrigin = asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim();
    }
    if (hasPayloadKey(p, 'changeSummary') || hasPayloadKey(p, 'change_summary')) {
      input.changeSummary = asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim();
    }
    if (hasPayloadKey(p, 'claims') || hasPayloadKey(p, 'wiki_claims')) {
      input.claims = asObjectArray(p, hasPayloadKey(p, 'claims') ? 'claims' : 'wiki_claims', 2000);
    }
    if (hasPayloadKey(p, 'evidence') || hasPayloadKey(p, 'wiki_evidence')) {
      input.evidence = asObjectArray(p, hasPayloadKey(p, 'evidence') ? 'evidence' : 'wiki_evidence', 4000);
    }
    if (hasPayloadKey(p, 'sourceLinks') || hasPayloadKey(p, 'source_links')) {
      input.sourceLinks = asObjectArray(p, hasPayloadKey(p, 'sourceLinks') ? 'sourceLinks' : 'source_links', 1000);
    }
    return moveAndUpdateWikiDoc(dataRoot, id, input, getAppliedConfig(), buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()));
  });

  ipcMain.handle('wiki:bulk-move-docs', async (_event, payload) => {
    const p = asObject(payload);
    const paths = asStringArray(p, 'paths', 500, 1024) || [];
    ensureWikiInitialized();
    return moveWikiDocs(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      paths,
      targetFolder: asString(p, 'targetFolder', '', 1024).trim() || asString(p, 'target_folder', '', 1024).trim()
    }, getAppliedConfig(), buildKnowledgeRuntime(getAppliedConfig(), getUpstreamToken()));
  });

  ipcMain.handle('wiki:reorder-docs', async (_event, payload) => {
    const p = asObject(payload);
    if (!Array.isArray(p.items) || p.items.length > 2000) throw new Error('wiki_doc_order_invalid');
    const rawItems = p.items;
    ensureWikiInitialized();
    const items = rawItems
      .map((item) => {
        const row = asObject(item);
        const out: any = {
          id: asString(row, 'id', '', 1024).trim(),
          path: asString(row, 'path', '', 1024).trim()
        };
        if (hasPayloadKey(row, 'category')) out.category = asString(row, 'category', '', 128).trim();
        if (hasPayloadKey(row, 'sortOrder')) {
          out.sortOrder = asNonNegativeInt(row, 'sortOrder', 0, 100000);
        } else if (hasPayloadKey(row, 'sort_order')) {
          out.sort_order = asNonNegativeInt(row, 'sort_order', 0, 100000);
        }
        return out;
      })
      .filter((item) => item.id || item.path);
    return reorderWikiDocs(dataRoot, { items }, getAppliedConfig());
  });

  ipcMain.handle('wiki:delete-doc', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    return deleteWikiDoc(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:bulk-delete-docs', async (_event, payload) => {
    const p = asObject(payload);
    const paths = asStringArray(p, 'paths', 500, 1024) || asStringArray(p, 'items', 500, 1024) || [];
    if (!paths.length) throw new Error('wiki_bulk_delete_paths_required');
    ensureWikiInitialized();
    return deleteWikiDocs(dataRoot, { paths }, getAppliedConfig());
  });

  ipcMain.handle('wiki:draft-edit-with-llm', async (event, payload) => {
    const p = asObject(payload);
    const docPath = asString(p, 'path', '', 1024).trim() || asString(p, 'id', '', 1024).trim();
    const instruction = asString(p, 'instruction', '', 16000).trim();
    const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
    if (!docPath) throw new Error('wiki_doc_id_required');
    if (!instruction) throw new Error('wiki_edit_instruction_required');
    ensureWikiInitialized();
    const upstreamConfig = {
      ...buildRagWorkerUpstreamConfig(),
      onDelta: streamRequestId
        ? (delta) => {
            event.sender.send('wiki:materialize-stream', {
              streamRequestId,
              path: docPath,
              operation: 'wiki_edit',
              ...asObject(delta)
            });
          }
        : undefined
    };
    try {
      const out = await draftWikiEditWithLlm(dataRoot, {
        ...p,
        path: docPath,
        instruction
      }, getAppliedConfig(), upstreamConfig);
      if (streamRequestId) {
        event.sender.send('wiki:materialize-stream', {
          streamRequestId,
          path: docPath,
          operation: 'wiki_edit',
          done: true
        });
      }
      return out;
    } catch (err) {
      if (streamRequestId) {
        event.sender.send('wiki:materialize-stream', {
          streamRequestId,
          path: docPath,
          operation: 'wiki_edit',
          error: String(err?.message || err || 'wiki_edit_failed'),
          done: true
        });
      }
      throw err;
    }
  });

  ipcMain.handle('wiki:create-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const documents = asObjectArray(p, 'documents', 100, 4 * 1024 * 1024) || [];
    if (!documents.length) throw new Error('wiki_change_set_documents_required');
    const coverageJson = JSON.stringify(asObject(p.coverage));
    if (coverageJson.length > 2 * 1024 * 1024) throw new Error('invalid_payload:coverage_too_large');
    const coverage = JSON.parse(coverageJson);
    ensureWikiInitialized();
    return createWikiChangeSet(dataRoot, {
      title: asString(p, 'title', '', 512).trim(),
      summary: asString(p, 'summary', '', 4096),
      sourceRawDocId: asString(p, 'sourceRawDocId', '', 256).trim() || asString(p, 'source_raw_doc_id', '', 256).trim(),
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      sourceRevision: asPositiveInt(p, 'sourceRevision', 1, 1000000) || asPositiveInt(p, 'source_revision', 1, 1000000),
      sourceHash: asString(p, 'sourceHash', '', 128).trim() || asString(p, 'source_hash', '', 128).trim(),
      provider: asString(p, 'provider', 'manual', 64).trim() || 'manual',
      model: asString(p, 'model', '', 256).trim(),
      instruction: asString(p, 'instruction', '', 4096),
      coverage,
      documents
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:list-change-sets', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return listWikiChangeSets(dataRoot, {
      status: asString(p, 'status', '', 64).trim(),
      sourcePath: asString(p, 'sourcePath', '', 1024).trim() || asString(p, 'source_path', '', 1024).trim(),
      targetPath: asString(p, 'targetPath', '', 1024).trim() || asString(p, 'target_path', '', 1024).trim(),
      limit: asPositiveInt(p, 'limit', 50, 500)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:get-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!id) throw new Error('wiki_change_set_id_required');
    ensureWikiInitialized();
    return getWikiChangeSet(dataRoot, id, getAppliedConfig());
  });

  ipcMain.handle('wiki:apply-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const changeSetId = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!changeSetId) throw new Error('wiki_change_set_id_required');
    const documentInput = asObject(p.document);
    const document = Object.keys(documentInput).length ? {
      itemId: asString(documentInput, 'itemId', '', 256).trim(),
      title: asString(documentInput, 'title', '', 512).trim(),
      summary: asString(documentInput, 'summary', '', 4096),
      tags: asStringArray(documentInput, 'tags', 32, 128) || [],
      bodyMarkdown: asString(documentInput, 'bodyMarkdown', '', 2 * 1024 * 1024)
    } : undefined;
    ensureWikiInitialized();
    return wikiApplyChangeSet(dataRoot, {
      changeSetId,
      includedItemIds: asStringArray(p, 'includedItemIds', 500, 256)
        || asStringArray(p, 'included_item_ids', 500, 256),
      document,
      reviewNote: asString(p, 'reviewNote', '', 4096) || asString(p, 'review_note', '', 4096),
      editOrigin: 'human_review'
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:reject-change-set', async (_event, payload) => {
    const p = asObject(payload);
    const changeSetId = asString(p, 'changeSetId', '', 256).trim()
      || asString(p, 'change_set_id', '', 256).trim()
      || asString(p, 'id', '', 256).trim();
    if (!changeSetId) throw new Error('wiki_change_set_id_required');
    ensureWikiInitialized();
    return rejectWikiChangeSet(dataRoot, {
      changeSetId,
      reason: asString(p, 'reason', '', 4096)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:run-lint', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return runWikiLint(dataRoot, {
      persist: asBoolean(p, 'persist', true),
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      paths: asStringArray(p, 'paths', 1000, 1024)
    }, getAppliedConfig());
  });

  registerKnowledgeRagIpc({ ipcMain, dataRoot, getAppliedConfig, ensureWikiInitialized, createMcpClient });

  ipcMain.handle('wiki:search', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return searchWikiDocs(dataRoot, {
      query: asString(p, 'query', '', 512).trim(),
      limit: asPositiveInt(p, 'limit', 20, 100),
      includeRaw: p.includeRaw === true || p.include_raw === true,
      rawOnly: p.rawOnly === true || p.raw_only === true,
      includeSystem: p.includeSystem === true || p.include_system === true,
      layer: asString(p, 'layer', '', 64).trim(),
      types: asStringArray(p, 'types', 32, 128),
      tagsAny: asStringArray(p, 'tagsAny', 32, 128) || asStringArray(p, 'tags_any', 32, 128),
      tagsAll: asStringArray(p, 'tagsAll', 32, 128) || asStringArray(p, 'tags_all', 32, 128),
      ann: p.ann !== false && p.semantic !== false,
      graph: p.graph !== false,
      debug: p.debug === true
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:related', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return relatedWikiDocs(dataRoot, {
      id: asString(p, 'id', '', 1024).trim(),
      path: asString(p, 'path', '', 1024).trim(),
      query: asString(p, 'query', '', 512).trim(),
      limit: asPositiveInt(p, 'limit', 20, 100)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:query', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return queryWiki(dataRoot, {
      question: asString(p, 'question', '', 4096).trim() || asString(p, 'query', '', 4096).trim(),
      limit: asPositiveInt(p, 'limit', 8, 50),
      saveMode: asString(p, 'saveMode', '', 64).trim() || asString(p, 'save_mode', '', 64).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:export-markdown', async (_event, payload) => {
    const p = asObject(payload);
    const targetDir = asString(p, 'targetDir', '', 4096).trim() || asString(p, 'target_dir', '', 4096).trim();
    if (!targetDir) throw new Error('target_dir_required');
    ensureWikiInitialized();
    return exportMarkdown(dataRoot, { targetDir }, getAppliedConfig());
  });

  ipcMain.handle('wiki:export-kb-zip', async (_event, payload) => {
    const p = asObject(payload);
    const zipPath = asString(p, 'zipPath', '', 4096).trim() || asString(p, 'zip_path', '', 4096).trim();
    if (!zipPath) throw new Error('zip_path_required');
    ensureWikiInitialized();
    return knowledgeImports.exportKbZip({zipPath});
  });

  ipcMain.handle('wiki:prewarm-embedding', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    if (typeof prewarmEmbeddingHost !== 'function') {
      return { ok: false, skipped: true, reason: 'embedding_host_prewarm_unavailable', warmed: false };
    }
    return prewarmEmbeddingHost(wikiSearchProjectionConfig(), {
      force: p.force === true,
      timeoutMs: asPositiveInt(p, 'timeoutMs', 60000, 10 * 60 * 1000)
    });
  });

  const retryWikiSearchSyncHandler = async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 1, 256)
      : 0;
    return searchProjectionWorkerCoordinator.run((appliedConfig) => runWikiSearchProjectionOnce({
      mode: 'retry',
      dataRoot,
      wikiConfig: wikiSearchProjectionConfig(appliedConfig),
      limit: asPositiveInt(p, 'limit', 1000, 1000),
      ...(batchSize ? { batchSize } : {}),
      preferDocId: asString(p, 'preferDocId', '', 128).trim() || asString(p, 'docId', '', 128).trim(),
      progressTotal: asPositiveInt(p, 'limit', 1000, 1000)
    }));
  };
  ipcMain.handle('wiki:retry-search-sync', retryWikiSearchSyncHandler);

  const rebuildWikiSearchIndexHandler = async (_event, payload) => {
    ensureWikiInitialized();
    const p = asObject(payload);
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    return searchProjectionWorkerCoordinator.run((appliedConfig) => runWikiSearchProjectionOnce({
      mode: 'rebuild',
      dataRoot,
      wikiConfig: wikiSearchProjectionConfig(appliedConfig),
      ...(batchSize ? { batchSize } : {}),
      executionMode: String(p.executionMode || p.execution_mode || '').toLowerCase() === 'throughput'
        ? 'throughput'
        : 'balanced',
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true,
      progressIntervalMs: 500
    }));
  };
  ipcMain.handle('wiki:rebuild-search-index', rebuildWikiSearchIndexHandler);

  const startWikiSearchDrainHandler = async () => {
    ensureWikiInitialized();
    const coordination = await searchProjectionWorkerCoordinator.begin();
    try {
      const stats = wikiStats(dataRoot, coordination.appliedConfig);
      const queueTotal = Math.max(0, Math.floor(Number(stats?.searchPending || 0)));
      if (queueTotal <= 0) {
        coordination.finalize();
        return { ok: true, skipped: true, reason: 'queue_empty', job_id: '' };
      }
      const batchSize = wikiSearchProjectionBatchSize(coordination.appliedConfig);
      return startManagedWorkerJob({
        kind: 'wiki_search_drain',
        payload: {
          kind: 'wiki_search_drain',
          limit: queueTotal,
          batchSize
        },
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: queueTotal, unit: 'docs', batchSize },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: queueTotal }
        },
        startWorker: startWikiSearchProjectionProcess,
        workerData: (jobId) => ({
          mode: 'drain',
          dataRoot,
          wikiConfig: wikiSearchProjectionConfig(coordination.appliedConfig),
          jobId,
          limit: queueTotal,
          batchSize,
          progressTotal: queueTotal,
          progressIntervalMs: 500
        }),
        onStatus: applyDetailedWorkerStatus,
        completedExtras: (result) => ({
          phase: 'completed',
          progress: result?.progress || null,
          stats: {
            processed: Number(result?.processed || 0),
            failed: Number(result?.failed || 0),
            skipped: Number(result?.skipped || 0),
            remaining: Number(result?.remaining || 0)
          }
        }),
        canceledExtras: () => ({
          phase: 'canceled'
        }),
        failedExtras: (_result, msg) => ({
          phase: 'failed',
          meta: {
            error: msg?.error && msg.error.message ? msg.error.message : String(msg?.error || '')
          }
        }),
        onFinalize: coordination.finalize,
        errorCode: 'wiki_search_drain_failed',
        workerErrorFallback: 'wiki_search_drain_worker_error',
        exitFallback: 'wiki_search_drain_worker_exited_without_result'
      });
    } catch (err) {
      coordination.finalize();
      throw err;
    }
  };
  ipcMain.handle('job:start-wiki-search-drain', startWikiSearchDrainHandler);

  const startWikiSearchRebuildHandler = async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    const jobPayload: any = {
      kind: 'wiki_search_rebuild',
      batchSize: batchSize || undefined,
      executionMode: String(p.executionMode || p.execution_mode || '').toLowerCase() === 'throughput'
        ? 'throughput'
        : 'balanced',
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true
    };
    const coordination = await searchProjectionWorkerCoordinator.begin();
    try {
      return startManagedWorkerJob({
        kind: 'wiki_search_rebuild',
        payload: jobPayload,
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: 0, unit: 'docs' },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: 0 }
        },
        startWorker: startWikiSearchProjectionProcess,
        workerData: (jobId) => ({
          mode: 'rebuild',
          dataRoot,
          wikiConfig: wikiSearchProjectionConfig(coordination.appliedConfig),
          jobId,
          ...(batchSize ? { batchSize } : {}),
          executionMode: jobPayload.executionMode,
          forceFullRebuild: jobPayload.forceFullRebuild,
          progressIntervalMs: 500
        }),
        onStatus: applyDetailedWorkerStatus,
        completedExtras: (result) => ({
          phase: 'completed',
          progress: result?.progress || null,
          stats: {
            processed: Number(result?.processed || 0),
            failed: Number(result?.failed || 0),
            skipped: Number(result?.skipped || 0),
            remaining: Number(result?.remaining || 0)
          }
        }),
        canceledExtras: () => ({
          phase: 'canceled'
        }),
        failedExtras: (_result, msg) => ({
          phase: 'failed',
          meta: {
            error: msg?.error && msg.error.message ? msg.error.message : String(msg?.error || '')
          }
        }),
        onFinalize: coordination.finalize,
        errorCode: 'wiki_search_rebuild_failed',
        workerErrorFallback: 'wiki_search_rebuild_worker_error',
        exitFallback: 'wiki_search_rebuild_worker_exited_without_result'
      });
    } catch (err) {
      coordination.finalize();
      throw err;
    }
  };
  ipcMain.handle('job:start-wiki-search-rebuild', startWikiSearchRebuildHandler);

  ipcMain.handle('job:start-wiki-search-optimize', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return startManagedInlineJob({
      kind: 'wiki_search_optimize',
      payload: { cleanup: p.cleanup !== false },
      initialExtras: { phase: 'optimizing' },
      run: () => optimizeWikiSearchIndex(dataRoot, getAppliedConfig(), { cleanup: p.cleanup !== false }),
      completedExtras: (result) => ({
        phase: 'completed',
        stats: {
          generation: Number(result?.generation || 0),
          dropped: Number(result?.cleanup?.dropped?.length || 0)
        }
      }),
      canceledExtras: { phase: 'canceled' },
      failedExtras: { phase: 'failed' },
      errorCode: 'wiki_search_optimize_failed'
    });
  });

  ipcMain.handle('job:start-wiki-import', async (_event, payload) => {
    const p=asObject(payload);
    const folderPath=asString(p,'folderPath','',4096).trim() || asString(p,'folder_path','',4096).trim();
    if(!folderPath)throw new Error('markdown_import_folder_required');
    const targetMode=asString(p,'targetMode','folder_name',64);
    if(!['folder_name','custom'].includes(targetMode))throw new Error('invalid_payload:targetMode');
    const collectionPath=targetMode==='custom' ? asString(p,'targetPath','',400).trim() : 'wiki';
    if(!collectionPath)throw new Error('target_path_required');
    return require('./knowledge/importBatchJob').startImportBatchJob({jobs,imports:knowledgeImports},{folderPath,collectionPath});
  });

  function startWikiKbImport({ zipPath, expectedArchiveHash, conflictPolicy, maxExpandedBytes = undefined, onFinalize = null }) {
    ensureWikiInitialized();
    const initialExtras = {
      phase: 'queued',
      progress: { current: 0, total: 0, unit: 'docs' },
      stats: { scanned: 0, rawImported: 0, rawUpdated: 0, wikiImported: 0, wikiUpdated: 0, skipped: 0, errors: 0 }
    };
    const completedExtras = (result) => ({
      phase: 'completed',
      progress: {
        current: Number(result?.stats?.scanned || 0),
        total: Number(result?.stats?.scanned || 0),
        unit: 'docs'
      },
      stats: result?.stats || null,
      meta: {
        imported_paths: Array.isArray(result?.importedPaths) ? result.importedPaths.slice(0, 20) : []
      }
    });

    if (isMemoryWikiConfig(getAppliedConfig()?.wiki)) {
      const payload = { zipPath, conflictPolicy };
      const jobId = jobs.startJob('wiki_kb_import', payload);
      jobs.setStatus(jobId, 'running', '', initialExtras);
      setImmediate(async () => {
        try {
          await require('./knowledge/archivePreview').verifyArchive(zipPath,expectedArchiveHash);
          const result = await importKbZip(dataRoot, {
            zipPath,
            conflictPolicy,
            maxExpandedBytes,
            onStatus: (row) => applyDetailedWorkerStatus(jobId, { type: 'status', ...row }),
            shouldCancel: () => jobs.isCancelRequested(jobId)
          }, getAppliedConfig());
          jobs.setResult(jobId, result);
          jobs.setStatus(jobId, 'completed', '', completedExtras(result));
        } catch (err) {
          if (isJobCanceledError(err) || jobs.isCancelRequested(jobId)) {
            jobs.setStatus(jobId, 'canceled', '', { phase: 'canceled' });
            return;
          }
          const e = normalizeError(err, 'wiki_kb_import_worker_failed');
          jobs.setStatus(jobId, 'failed', `${e.code}:${e.message}`, { phase: 'failed' });
        } finally {
          onFinalize?.(jobId);
        }
      });
      return { job_id: jobId };
    }

    return startManagedWorkerJob({
      kind: 'wiki_kb_import',
      payload: { zipPath, conflictPolicy },
      initialStatus: 'running',
      initialExtras,
      startWorker: startWikiKbImportWorker,
      workerData: () => ({
        dataRoot,
        zipPath,
        expectedArchiveHash,
        conflictPolicy,
        maxExpandedBytes,
        wikiConfig: fileModeManualSearchConfig(getAppliedConfig())
      }),
      errorCode: 'wiki_kb_import_worker_failed',
      workerErrorFallback: 'wiki_kb_import_worker_error',
      exitFallback: 'wiki_kb_import_worker_exited_without_result',
      onStatus: applyDetailedWorkerStatus,
      onFinalize,
      completedExtras,
      onResult: () => {
        const pending = Number(wikiStats(dataRoot, getAppliedConfig())?.searchPending || 0);
        if (pending > 0) scheduleSearchProjectionDrain(dataRoot, { limit: Math.max(100, pending), delayMs: 25 }, getAppliedConfig());
      },
      canceledExtras: { phase: 'canceled' },
      failedExtras: { phase: 'failed' }
    });
  }

  async function registerAgenticKbFile(options) {
    return registerKbFile({
      ...options,
      writeMarkdown(input) {
        const appliedConfig = getAppliedConfig();
        const result = createWikiDoc(dataRoot, { ...input, layer: 'wiki', ifExists: 'skip', origin: 'import' }, appliedConfig);
        if (result.status === 'split_required') throw new Error('kb_registration_split_required');
        return {
          ok: true,
          stats: { scanned: 1, wikiImported: result.skipped ? 0 : 1, wikiUpdated: 0, skipped: result.skipped ? 1 : 0 },
          paths: [result.path], search: wikiSearchAcknowledgement(appliedConfig)
        };
      },
      async restoreZip({ zipPath, expectedArchiveHash, signal }) {
        signal.throwIfAborted();
        let jobId;
        const cancel = () => {
          if (jobs.cancelJob(jobId)) requestWorkerCancel(activeWorkerByJobId.get(jobId));
        };
        try {
          const job = await new Promise<any>((resolve) => {
            jobId = startWikiKbImport({ zipPath, expectedArchiveHash, conflictPolicy: 'skip',
              maxExpandedBytes: KNOWLEDGE_LIMITS.expandedBytes,
              onFinalize: (id) => resolve(jobs.getJob(id)) }).job_id;
            signal.addEventListener('abort', cancel, { once: true });
          });
          if (job?.status !== 'completed' || !job.result?.ok) throw new Error(job?.error || 'kb_registration_restore_failed');
          return {
            ok: true, job_id: jobId, stats: job.result.stats,
            paths: job.result.importedPaths.filter((docPath) => docPath.startsWith('wiki/')).slice(0, 20),
            search: wikiSearchAcknowledgement(getAppliedConfig())
          };
        } finally { signal.removeEventListener('abort', cancel); }
      }
    });
  }

  function wikiSearchAcknowledgement(appliedConfig) {
    try {
      const { searchPending: pending, searchFailed: failed } = wikiStats(dataRoot, appliedConfig);
      return { pending, failed, status: pending === 0 ? 'index_idle'
        : appliedConfig?.wiki?.searchSyncMode === 'manual' ? 'manual_index_update_needed' : 'index_update_pending' };
    } catch {
      return { status: 'index_status_unavailable' };
    }
  }

  ipcMain.handle('job:start-wiki-kb-import', async (_event, payload) => {
    const p = asObject(payload);
    const expectedArchiveHash = asString(p, 'expectedArchiveHash', '', 64);
    const zipPath = asString(p, 'zipPath', '', 4096).trim() || asString(p, 'zip_path', '', 4096).trim();
    const conflictPolicy = asString(p, 'conflictPolicy', 'overwrite', 64).trim() || 'overwrite';
    if (!zipPath) throw new Error('zip_path_required');
    if (!new Set(['overwrite', 'skip']).has(conflictPolicy)) throw new Error('invalid_payload:conflictPolicy');
    return startWikiKbImport({ zipPath, expectedArchiveHash, conflictPolicy });
  });

  ipcMain.handle('job:get', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.getJob(asString(p, 'jobId', '', 128)) || null;
  });

  ipcMain.handle('job:list', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.listJobs(asPositiveInt(p, 'limit', 100, 500), {
      includeHistory: asBoolean(p, 'includeHistory', true),
      includeResult: asBoolean(p, 'includeResult', true)
    });
  });

  ipcMain.handle('job:cancel', async (_event, payload) => {
    const p = asObject(payload);
    const jobId = asString(p, 'jobId', '', 128);
    const ok = jobs.cancelJob(jobId);
    const worker = activeWorkerByJobId.get(jobId);
    if (ok && worker) {
      await cancelWorkerGracefully(worker);
    }
    return { ok };
  });

  function beginShutdown() {
    if (ipcShutdownPromise) return ipcShutdownPromise;
    ipcShuttingDown = true;
    desktopAgenticFollowUps.close();
    ipcShutdownPromise = (async () => {
      const abortReason = 'app_shutting_down';
      const readerCancels: Promise<any>[] = [];
      const activeDesktopAgenticCount = desktopAgenticRuns.listSnapshots().length;
      for (const state of activeChatRequestById.values()) {
        state?.controller?.abort?.(abortReason);
        if (state?.reader && typeof state.reader.cancel === 'function') {
          readerCancels.push(Promise.resolve(state.reader.cancel(abortReason)).catch(() => {}));
        }
      }

      let canceledJobs = 0;
      for (const job of jobs.listJobs(500)) {
        if (jobs.cancelJob(job.job_id)) canceledJobs += 1;
      }
      const workers = Array.from(activeWorkerByJobId.values());
      await Promise.allSettled([
        Promise.allSettled([
          desktopAgenticRuns.shutdown(abortReason),
          workspaceMemory?.shutdown(),
          shutdownCodexRuns(),
          agenticDrafts.drain()
        ]).then(() => sshConnections.shutdown()),
        shutdownCodexGeneration(),
        knowledgeImports.shutdown(),
        stopBackgroundSearchProjectionDrains(dataRoot, getAppliedConfig()),
        ...readerCancels,
        ...workers.map((worker) => cancelWorkerGracefully(worker))
      ]);
      activeWorkerByJobId.clear();
      return {
        ok: true,
        canceledJobs,
        canceledWorkers: workers.length,
        canceledRequests: activeChatRequestById.size + activeDesktopAgenticCount
      };
    })();
    return ipcShutdownPromise;
  }

  return {
    beginShutdown,
    isShuttingDown: () => ipcShuttingDown
  };
}

module.exports = {
  registerIpc,
  __test: {
    agenticStreamErrorDetails,
    configureMcpAfterSave,
    createAgenticStreamErrorEvent,
    createSearchProjectionWorkerCoordinator,
    createTrustedIpcMain,
    getManagedMcpStatus,
    isTrustedRendererUrl,
    reloadManagedMcp,
    runRagWorkerForPrepare,
    testManagedMcpServer,
    trustedRendererUrl
  }
};
