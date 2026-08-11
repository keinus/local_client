const fs = require('node:fs');
const crypto = require('node:crypto');
const { BrowserWindow, dialog, ipcMain: electronIpcMain, shell } = require('electron');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');
const { createJobManager } = require('./jobManager');
const { saveOpenWebUiToken, hasOpenWebUiToken, loadOpenWebUiToken, tokenFilename } = require('./secretStore');
const { defaultConfig, loadRuntimeConfig, saveRuntimeConfig, normalizeRuntimeConfig } = require('./config');
const { normalizeError } = require('./errors');
const { fetchModelCatalog, fallbackModelCatalog } = require('./modelCatalog');
const { normalizeApiPaths } = require('./apiPaths');
const { postJson } = require('./localHttpJsonClient');
const { longLivedFetch } = require('./longLivedFetch');
const { resolveOpenAiModelProfile } = require('./openAiModelProfile');
const { shiftSseFrames, extractSseDataLines } = require('./sse');
const { applyHotReloadConfig, refreshRuntimeTokenState } = require('./runtimeState');
const { buildRagResult } = require('./workers/ragWorker');
const { runRagWorkerOnce } = require('./ragWorkerRunner');
const { prepareMcpRagPayload } = require('./mcpRagSearch');
const { messageReasoningText, textFromTextPartsOnly } = require('./thinkingContent');
const { getWikiVectorSupportStatus, getWikiVectorDiagnostics } = require('./wikiVectorStore');
const { settleSavedEmbeddingDevice } = require('./embeddingDeviceProbe');
const {
  installEmbeddingHost,
  embedTextsWithHost,
  getEmbeddingHostRuntimeStatus,
  getEmbeddingHostTelemetry,
  prewarmEmbeddingHost,
  resetEmbeddingHost
} = require('./embeddingHost');
const { getWikiVectorDrainHostStatus } = require('./wikiVectorDrainHost');
const { loadPrompt, normalizePromptId } = require('./promptResources');
const { readChatAttachmentDataUrl, sanitizeChatAttachmentMetadata, saveChatAttachment } = require('./attachmentStore');
const { estimateAppDbMemory, runAppDbMaintenance } = require('./sqliteDb');
const {
  ensureAgenticWorkspace,
  listAgenticWorkspaces,
  getAgenticWorkspace,
  touchAgenticWorkspace,
  publicAgenticWorkspace
} = require('./agentic/workspaceRegistry');
const {
  listPendingApprovals,
  decideApproval,
  getApproval
} = require('./agentic/approvalStore');
const { createAgenticSessionStore } = require('./agentic/sessionStore');
const { getAgenticRun, listAgenticSessionMessages } = require('./agentic/sessionDb');
const {
  saveWorkspaceAgenticRun,
  listWorkspaceAgenticRuns,
  getWorkspaceAgenticRun
} = require('./agentic/workspaceHistory');
const {
  listManageableSkills,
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
  stripAgenticSlashCommandFromContent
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
const { resolvePython } = require('./agentic/tools/codeExecutionTool');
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
  addRawSource,
  replaceRawSource,
  suggestSplit,
  materializeRawSourceWithLlm,
  draftWikiEditWithLlm,
  createWikiChangeSet,
  listWikiChangeSets,
  getWikiChangeSet,
  applyWikiChangeSet,
  rejectWikiChangeSet,
  listWikiRevisions,
  restoreWikiRevision,
  runWikiLint,
  searchWikiDocs,
  queryWiki,
  relatedWikiDocs,
  exportMarkdown,
  exportKbZip,
  importKbZip,
  importMarkdownFolder,
  wikiStats,
  vectorSyncBatchSizeFor,
  scheduleVectorSyncDrain,
  pauseBackgroundVectorDrains,
  resumeBackgroundVectorDrains,
  stopBackgroundVectorDrains
} = require('./wikiStore');

const STREAM_RETURN_PREVIEW_CHARS = 32768;
const MAX_RAG_DOC_TOP_K = 100;
const HTML_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
const WIKI_LIST_DOCS_LIMIT_MAX = 100000;

function trustedRendererPath() {
  return path.resolve(__dirname, '..', 'renderer', 'index.html');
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

function createVectorWorkerCoordinator({ getAppliedConfig, pause, resume }) {
  let active = false;

  function busyError() {
    const err = new Error('vector_worker_busy');
    (err as any).code = 'vector_worker_busy';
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

function isAllowedHtmlPreviewUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    return false;
  }
  return parsed.protocol === 'data:' || parsed.protocol === 'blob:' || parsed.protocol === 'about:';
}

function normalizeHtmlPreviewDocument(html, title = 'HTML Preview') {
  const body = String(html || '');
  if (/^\s*<!doctype\s+html\b/i.test(body) || /<html(?:\s|>)/i.test(body)) {
    return body;
  }
  const safeTitle = String(title || 'HTML Preview')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    `<title>${safeTitle}</title>`,
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>'
  ].join('\n');
}

function createHtmlPreviewWindow(ownerWindow, html, title = 'HTML Preview') {
  const previewTitle = String(title || 'HTML Preview').trim().slice(0, 120) || 'HTML Preview';
  const partition = `html-preview-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 640,
    minHeight: 420,
    title: previewTitle,
    parent: ownerWindow && !ownerWindow.isDestroyed() ? ownerWindow : undefined,
    modal: false,
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      partition
    }
  });
  const ses = win.webContents.session;
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedHtmlPreviewUrl(details.url) });
  });
  ses.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  if (typeof ses.setPermissionCheckHandler === 'function') {
    ses.setPermissionCheckHandler(() => false);
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedHtmlPreviewUrl(url)) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (!isAllowedHtmlPreviewUrl(url)) event.preventDefault();
  });
  const document = normalizeHtmlPreviewDocument(html, previewTitle);
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(document)}`;
  win.loadURL(dataUrl);
  return win;
}

function asObject(input): any {
  return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
}

function asBoolean(input, key, defaultValue = false) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  if (typeof raw === 'boolean') return raw;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return defaultValue;
}

function hasPayloadKey(input, key) {
  return Object.prototype.hasOwnProperty.call(asObject(input), key);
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

function asString(input, key, defaultValue = '', maxLen = 4096) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return defaultValue;
  const value = String(raw);
  if (value.length > maxLen) throw new Error(`invalid_payload:${key}_too_long`);
  return value;
}

function fileModeManualVectorConfig(config) {
  const cfg = fileModeConfig(config);
  return {
    ...cfg,
    wiki: {
      ...asObject(cfg.wiki),
      vectorSyncMode: 'manual'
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

function agenticEventErrorMessage(event: any = {}) {
  if (!event || typeof event !== 'object') return '';
  const type = String(event.type || event.event || '').trim();
  if (!new Set(['runtime_error', 'run_failed', 'stream_error', 'recovery_limit']).has(type)) return '';
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  if (output.retrying === true || String(output.status || '').trim() === 'retrying') return '';
  return String(event.message || output.error || output.message || event.error || type).trim();
}

function agenticStreamStatus(respOk, approvalRequired, agenticError) {
  if (!respOk || agenticError) return 'failed';
  return approvalRequired ? 'waiting_approval' : 'completed';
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
  const message = compactStreamErrorField(error?.message || error || fallback, 1000) || fallback;
  const details: any = {
    message,
    name: compactStreamErrorField(error?.name, 120) || 'Error'
  };
  const code = compactStreamErrorField(error?.code, 240);
  if (code) details.code = code;
  const timeoutMs = Number(error?.timeoutMs || 0);
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) details.timeoutMs = timeoutMs;
  const cause = serializeStreamErrorCause(error?.cause);
  if (cause) details.cause = cause;
  const stack = compactStreamErrorField(error?.stack, 3000);
  if (stack) details.stack = stack;
  return details;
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

function localProviderRequestHost(host) {
  const value = String(host || '').trim();
  if (!value || value === '0.0.0.0' || value === '::') return '127.0.0.1';
  if (value.includes(':') && !value.startsWith('[')) return `[${value}]`;
  return value;
}

function localProviderChatUrl(config, apiPaths) {
  return `http://${localProviderRequestHost(config?.provider?.listenHost)}:${config?.provider?.port}${apiPaths.providerChatCompletionsPath}`;
}

function localProviderRequestTimeoutMs(config) {
  const raw = Number(config?.provider?.upstreamTimeoutMs || 900000);
  const upstreamTimeoutMs = Number.isFinite(raw) && raw > 0 ? raw : 900000;
  return Math.max(31 * 60 * 1000, upstreamTimeoutMs + 60000);
}

function asPositiveInt(input, key, defaultValue, maxValue = 10000) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`invalid_payload:${key}`);
  return Math.min(Math.floor(n), maxValue);
}

function asNonNegativeInt(input, key, defaultValue = 0, maxValue = 10000) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null || raw === '') return defaultValue;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`invalid_payload:${key}`);
  return Math.min(Math.floor(n), maxValue);
}

function asStringArray(input, key, maxItems = 64, maxLen = 256) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error(`invalid_payload:${key}`);
  return raw
    .slice(0, maxItems)
    .map((v) => String(v || ''))
    .map((v) => v.slice(0, maxLen));
}

function asObjectArray(input, key, maxItems = 1000, maxJsonChars = 2 * 1024 * 1024) {
  const obj = asObject(input);
  const raw = obj[key];
  if (raw == null) return undefined;
  if (!Array.isArray(raw)) throw new Error(`invalid_payload:${key}`);
  const rows = raw.slice(0, maxItems).map((row) => asObject(row));
  const json = JSON.stringify(rows);
  if (json.length > maxJsonChars) throw new Error(`invalid_payload:${key}_too_large`);
  return JSON.parse(json);
}

function compactAgenticConversationText(value, maxChars = 12000) {
  const text = String(value || '').trim();
  const limit = Math.max(1000, Math.min(60000, Number(maxChars || 12000)));
  if (text.length <= limit) return text;
  const head = Math.floor(limit * 0.55);
  const tail = Math.max(1000, limit - head - 80);
  return [
    text.slice(0, head).trimEnd(),
    '',
    '[...agentic conversation content truncated...]',
    '',
    text.slice(-tail).trimStart()
  ].join('\n');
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
    const text = String(part.text || '').slice(0, 20000);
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

function buildAgenticConversationMessages(dataRoot, threadId, prompt, options: any = {}) {
  const currentPrompt = String(prompt || '').trim();
  const normalizedThreadId = String(threadId || '').trim() || 'agentic';
  const maxRuns = Math.max(1, Math.min(20, Number(options.maxRuns || 12)));
  const maxMessages = Math.max(1, Math.min(40, Number(options.maxMessages || 24)));
  const messages: any[] = [];
  try {
    const workspaceRoot = String(options.workspaceRoot || options.workspace_root || '').trim();
    const workspaceRuns = workspaceRoot
      ? listWorkspaceAgenticRuns(workspaceRoot, {
        threadId: normalizedThreadId,
        limit: maxRuns
      })
      : [];
    const runs = (workspaceRuns.length
      ? workspaceRuns
      : createAgenticSessionStore(dataRoot).listRuns(normalizedThreadId, maxRuns, {
        includeMessages: true,
        messageLimit: maxMessages
      })).reverse();
    for (const run of runs) {
      const runMessages = Array.isArray(run?.messages) ? run.messages : [];
      const priorUser = runMessages
        .filter((message) => String(message?.role || '') === 'user' && String(message?.content || '').trim())
        .pop();
      const priorAssistant = String(run?.final_text || run?.finalText || '').trim();
      const priorPrompt = String(priorUser?.content || run?.prompt || run?.task || '').trim();
      if (priorPrompt) {
        messages.push({
          role: 'user',
          content: compactAgenticConversationText(priorPrompt, options.userMaxChars || 8000)
        });
      }
      if (priorAssistant) {
        messages.push({
          role: 'assistant',
          content: compactAgenticConversationText(priorAssistant, options.assistantMaxChars || 12000)
        });
      }
    }
  } catch {
    // Conversation history is best-effort; a corrupt local store should not block a new task.
  }
  const currentContent = Array.isArray(options.currentContent) ? options.currentContent : currentPrompt;
  if (currentPrompt || Array.isArray(currentContent)) {
    messages.push({ role: 'user', content: currentContent });
  }
  return messages.slice(-maxMessages);
}

function normalizeStoredAgenticMessageForResume(message: any = {}) {
  const role = String(message.role || '').trim();
  if (!['system', 'user', 'assistant', 'tool'].includes(role)) return null;
  const out: any = {
    role,
    content: typeof message.content === 'string' ? message.content : ''
  };
  if (message.name) out.name = String(message.name || '').trim();
  if (message.tool_call_id) out.tool_call_id = String(message.tool_call_id || '').trim();
  if (Array.isArray(message.tool_calls)) out.tool_calls = message.tool_calls;
  return out;
}

function buildAgenticResumeMessages(dataRoot, approval) {
  const sessionId = String(approval?.sessionId || approval?.session_id || '').trim();
  const rows = sessionId ? listAgenticSessionMessages(dataRoot, sessionId, 1000) : [];
  const messages = rows.map(normalizeStoredAgenticMessageForResume).filter(Boolean);
  const replayResult = approval?.replayResult || approval?.decision?.execution || {};
  const toolCallId = String(approval?.toolCallId || approval?.request?.toolCallId || '').trim();
  const toolName = String(approval?.toolName || approval?.operation || '').trim();
  if (toolCallId) {
    messages.push({
      role: 'tool',
      tool_call_id: toolCallId,
      name: toolName,
      content: JSON.stringify({
        ok: Boolean(replayResult?.ok === true),
        result: replayResult
      })
    });
  } else {
    messages.push({
      role: 'user',
      content: [
        'Approval replay completed. Continue the current agentic task using this tool result.',
        '',
        JSON.stringify({
          approval_id: approval?.id || '',
          operation: approval?.operation || '',
          replay_result: replayResult
        })
      ].join('\n')
    });
  }
  return messages;
}

function buildAgenticApprovalResumeMetadata(approval) {
  const replayResult = approval?.replayResult || approval?.decision?.execution || {};
  return {
    approval_id: approval?.id || '',
    approvalId: approval?.id || '',
    previous_run_id: approval?.runId || '',
    previousRunId: approval?.runId || '',
    previous_session_id: approval?.sessionId || '',
    previousSessionId: approval?.sessionId || '',
    operation: approval?.operation || '',
    tool_call_id: approval?.toolCallId || '',
    toolCallId: approval?.toolCallId || '',
    tool_name: approval?.toolName || approval?.operation || '',
    toolName: approval?.toolName || approval?.operation || '',
    arguments: approval?.arguments || approval?.request?.arguments || {},
    replay_result: replayResult,
    replayResult
  };
}

function buildAgenticApprovalResumePlaceholderMessages() {
  return [{
    role: 'user',
    content: 'Continue the current agentic session after approval replay.'
  }];
}

function workspaceAgenticThreadModel(workspaceRoot, threadId) {
  const normalizedWorkspaceRoot = String(workspaceRoot || '').trim();
  const normalizedThreadId = String(threadId || '').trim();
  if (!normalizedWorkspaceRoot || !normalizedThreadId) return '';
  const runs = listWorkspaceAgenticRuns(normalizedWorkspaceRoot, {
    threadId: normalizedThreadId,
    limit: 100
  });
  const run = runs.find((row) => String(row?.model || '').trim());
  return String(run?.model || '').trim();
}

function resolveAgenticThreadModel(options: any = {}) {
  const requestedModel = String(options.requestedModel || '').trim();
  const previousModel = String(options.previousModel || '').trim();
  const workspaceModel = workspaceAgenticThreadModel(
    options.workspaceRoot,
    options.threadId
  );
  if (previousModel && workspaceModel && previousModel !== workspaceModel) {
    throw new Error('agentic_thread_model_mismatch');
  }
  const lockedModel = previousModel || workspaceModel;
  if (requestedModel && lockedModel && requestedModel !== lockedModel) {
    throw new Error('agentic_thread_model_mismatch');
  }
  const model = lockedModel || requestedModel || String(options.fallbackModel || '').trim();
  if (!model) throw new Error('model_required');
  return model;
}

function resolveAgenticApprovalRunContext(dataRoot, workspace, approval, requestedThreadId = '') {
  const previousRun = approval.runId
    ? getAgenticRun(dataRoot, approval.runId, { includeEvents: true })
    : null;
  const previousWorkspaceRun = approval.runId
    ? getWorkspaceAgenticRun(workspace.root, approval.runId)
    : null;
  const sessionThreadId = String(previousRun?.thread_id || previousRun?.threadId || '').trim();
  const workspaceThreadId = String(previousWorkspaceRun?.threadId || previousWorkspaceRun?.thread_id || '').trim();
  if (sessionThreadId && workspaceThreadId && sessionThreadId !== workspaceThreadId) {
    throw new Error('agentic_approval_thread_mismatch');
  }
  const authoritativeThreadId = sessionThreadId || workspaceThreadId;
  const suppliedThreadId = String(requestedThreadId || '').trim();
  if (authoritativeThreadId && suppliedThreadId && authoritativeThreadId !== suppliedThreadId) {
    throw new Error('agentic_approval_thread_mismatch');
  }
  const threadId = authoritativeThreadId || suppliedThreadId;
  if (!threadId) throw new Error('agentic_approval_thread_required');
  return {
    previousRun,
    previousWorkspaceRun,
    threadId,
    previousModel: String(previousRun?.model || previousWorkspaceRun?.model || '').trim()
  };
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

function startWikiImportWorker(jobData, onMessage, onError, onExit) {
  return startWorker('wikiImportWorker.js', jobData, onMessage, onError, onExit);
}

function startWikiKbImportWorker(jobData, onMessage, onError, onExit) {
  return startWorker('wikiKbImportWorker.js', jobData, onMessage, onError, onExit);
}

function startWikiVectorSyncWorker(jobData, onMessage, onError, onExit) {
  return startWorker('wikiVectorSyncWorker.js', jobData, onMessage, onError, onExit);
}

function addPrepareRagTimings(result, startedAt, mode = 'worker') {
  if (result?.ragTrace && typeof result.ragTrace === 'object') {
    const totalMs = Date.now() - startedAt;
    const timings = result.ragTrace.timings && typeof result.ragTrace.timings === 'object'
      ? result.ragTrace.timings
      : {};
    result.ragTrace = {
      ...result.ragTrace,
      timings: {
        ...timings,
        provider_worker_mode: mode,
        provider_worker_total_ms: totalMs,
        provider_worker_overhead_ms: Math.max(0, totalMs - Number(timings.total_ms || 0))
      }
    };
  }
  return result;
}

function runRagWorkerForPrepare(workerData, signal, options: any = {}) {
  return (async () => {
    if (signal?.aborted) throw createAbortError(signal.reason || 'rag_prepare_aborted');
    const startedAt = Date.now();
    const preparedWorkerData = await prepareMcpRagPayload(workerData, {
      signal,
      createMcpClient: options.createMcpClient
    });
    const result = await buildRagResult(preparedWorkerData);
    if (signal?.aborted) throw createAbortError(signal.reason || 'rag_prepare_aborted');
    return addPrepareRagTimings(result, startedAt, 'inline_rerank');
  })();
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
  return withManagedMcpClient(createMcpClient, 'admin_status', (client) => client.status());
}

async function testManagedMcpServer(createMcpClient, serverId) {
  const id = String(serverId || '').trim();
  if (!id) throw new Error('mcp_server_id_required');
  return withManagedMcpClient(createMcpClient, 'admin_test', async (client) => {
    const discovery = await client.discoverServer(id, { force: true, probeAll: true });
    return {
      ok: discovery?.available === true,
      server: discovery?.server || { id, title: id },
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
  providerKey,
  dataRoot,
  logFile,
  historyStore,
  requestAppQuit = () => {},
  ipcMainDelegate = electronIpcMain,
  wikiApplyChangeSet = applyWikiChangeSet,
  createMcpClient = null,
  configureMcpHost = null
}) {
  const ipcMain = createTrustedIpcMain(ipcMainDelegate, {
    allowMissingSenderUrl: (process as any).type !== 'browser'
  });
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

  function agenticWorkspaceRootFromPayload(payload) {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace?.root) throw new Error('workspace_unknown');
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
      timeoutMs: Number(appliedConfig?.provider?.upstreamTimeoutMs || 900000),
      upstreamMaxBytes,
      maxBodyBytes: upstreamMaxBytes
    };
  }

  function resolveSafeDocTopK(ragInput) {
    const appliedConfig = getAppliedConfig();
    const raw = Number(asObject(ragInput).doc_top_k);
    const fallback = Number(appliedConfig?.rag?.docTopKDefault || 20);
    const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
    return Math.max(1, Math.min(MAX_RAG_DOC_TOP_K, Math.floor(value)));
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
  const activeAgenticRuns = new Map();
  const activeWikiMaterializeByStreamRequestId = new Map();
  let ipcShuttingDown = false;
  let ipcShutdownPromise: Promise<any> | null = null;
  const vectorWorkerCoordinator = createVectorWorkerCoordinator({
    getAppliedConfig,
    pause: (appliedConfig) => pauseBackgroundVectorDrains(dataRoot, appliedConfig),
    resume: (appliedConfig) => resumeBackgroundVectorDrains(dataRoot, appliedConfig)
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

  function wikiVectorWorkerConfig(configValue: any = null) {
    const cfg = configValue && typeof configValue === 'object' ? configValue : getAppliedConfig()?.wiki || {};
    return {
      ...(cfg.wiki && typeof cfg.wiki === 'object' ? cfg.wiki : cfg),
      databaseMode: 'file'
    };
  }

  function wikiVectorWorkerBatchSize(configValue: any = null, input: any = {}) {
    if (typeof vectorSyncBatchSizeFor !== 'function') return 1;
    return vectorSyncBatchSizeFor(input, wikiVectorWorkerConfig(configValue));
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

  function saveMcpRuntimeConfig(nextConfig) {
    const savedConfig = saveRuntimeConfig(dataRoot, normalizeRuntimeConfig(nextConfig));
    applyHotReloadConfig(runtimeState, dataRoot, savedConfig);
    void configureMcpAfterSave(savedConfig, configureMcpHost);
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

  function runWikiVectorWorkerOnce(payload: any = {}, options: any = {}) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        fn(value);
      };
      let worker;
      try {
        worker = startWikiVectorSyncWorker(
          payload,
          (msg) => {
            if (!msg || typeof msg !== 'object') return;
            if (handleWorkerEmbeddingRequest(worker, msg)) return;
            if (msg.type === 'result') {
              finish(resolve, msg.result || null);
            } else if (msg.type === 'error') {
              const normalized = normalizeError(msg.error, 'wiki_vector_sync_worker_failed');
              const err = new Error(`${normalized.code}:${normalized.message}`);
              (err as any).code = normalized.code;
              finish(reject, err);
            }
          },
          (err) => finish(reject, err),
          () => {
            if (!settled) finish(reject, new Error('wiki_vector_worker_exited_without_result'));
          }
        );
      } catch (err) {
        finish(reject, err);
        return;
      }
      if (worker && typeof worker.unref === 'function' && options.unref === true) {
        worker.unref();
      }
    });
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
        if (String(kind || '').startsWith('wiki_vector_') && result && result.ok === false) {
          const resultError = String(
            result.reason ||
            result.errors?.[0]?.error ||
            errorCode ||
            'wiki_vector_job_failed'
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
    const wikiVectorSupportBase = getWikiVectorSupportStatus(appliedConfig);
    const wikiVectorSupport = typeof getWikiVectorDiagnostics === 'function'
      ? await getWikiVectorDiagnostics(dataRoot, appliedConfig).catch(() => wikiVectorSupportBase)
      : wikiVectorSupportBase;
    const embeddingHostTelemetry = typeof getEmbeddingHostTelemetry === 'function'
      ? getEmbeddingHostTelemetry(appliedConfig)
      : null;
    return {
      providerHost: appliedConfig.provider.listenHost,
      providerPort: appliedConfig.provider.port,
      dataRoot,
      logFile,
      providerKeyHint: `${providerKey.slice(0, 6)}...`,
      historyStoreMode: historyStore.getStoreMode(),
      historyStorePath: historyStore.getStorePath(),
      lanceEnabled: wikiVectorSupport.lanceOk,
      lanceStatus: wikiVectorSupport,
      wikiVectorSupport,
      embeddingHostTelemetry,
      vectorDrainHost: typeof getWikiVectorDrainHostStatus === 'function'
        ? getWikiVectorDrainHostStatus()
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

  ipcMain.handle('prompt:get', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 256).trim();
    return {
      id: normalizePromptId(id),
      content: loadPrompt(id)
    };
  });

  ipcMain.handle('database:meta', async () => {
    return estimateAppDbMemory(dataRoot, getAppliedConfig());
  });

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
      vacuum: p.vacuum !== false,
      optimizeFts: p.optimizeFts !== false
    });
    const flushed = { ok: true, skipped: 'app_lifecycle_only', bytes: 0 };
    return { ...out, flushed };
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
    return {
      ok: true,
      windowId: previewWindow.id,
      bytes
    };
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
    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, path: '' };
    }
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
    if (result.canceled || !result.filePaths?.[0]) {
      return { canceled: true, path: '' };
    }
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
    if (result.canceled || !result.filePath) {
      return { canceled: true, path: '' };
    }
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

  ipcMain.handle('agentic:open-workspace-in-explorer', async (_event, payload) => {
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const error = await shell.openPath(targetPath);
    if (error) throw new Error(`open_path_failed:${targetPath}:${error}`);
    return { ok: true, path: targetPath };
  });

  ipcMain.handle('agentic:open-workspace-in-vscode', async (_event, payload) => {
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    const uri = vscodeFileUriForPath(targetPath);
    await shell.openExternal(uri);
    return { ok: true, path: targetPath };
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
      workspaces: listAgenticWorkspaces(dataRoot).map(publicAgenticWorkspace)
    };
  });

  ipcMain.handle('agentic:save-workspace-policy', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    const policy = saveWorkspacePolicy(workspace.root, asObject(p.policy));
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
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await getGitStatus(targetPath);
  });

  ipcMain.handle('agentic:git-diff', async (_event, payload) => {
    const p = asObject(payload);
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await getGitDiff(targetPath, p);
  });

  ipcMain.handle('agentic:git-worktrees', async (_event, payload) => {
    const targetPath = agenticWorkspaceRootFromPayload(payload);
    return await listGitWorktrees(targetPath);
  });

  ipcMain.handle('agentic:git-action', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (!workspaceId) throw new Error('workspace_required');
    const targetPath = agenticWorkspaceRootFromPayload(p);
    return await executeGitAction(targetPath, p, { dataRoot, workspaceId });
  });

  ipcMain.handle('agentic:git-init', async (event, payload) => {
    const p = asObject(payload);
    const targetPath = agenticWorkspaceRootFromPayload(p);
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
    return await initGitRepository(targetPath, {
      explicit: true,
      confirmation: 'git init'
    });
  });

  ipcMain.handle('agentic:get-tool-config', async () => {
    const cfg = getAppliedConfig();
    const agentic = cfg?.agentic || defaultConfig().agentic;
    const python = resolvePython(agentic?.codeExecution?.pythonPath || '');
    return {
      ok: true,
      agentic,
      diagnostics: {
        python: {
          available: Boolean(python),
          executable: python || '',
          configuredPath: String(agentic?.codeExecution?.pythonPath || '')
        },
        terminal: {
          backend: String(agentic?.terminal?.backend || 'local')
        }
      }
    };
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
    const installed = installMcpZipPackage(dataRoot, getAppliedConfig(), zipPath);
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
    const snapshot = saveMcpRuntimeConfig(removed.config);
    let cleanupError = '';
    let packageDirRemains = false;
    if (removed.packageDir) {
      try {
        fs.rmSync(removed.packageDir, { recursive: true, force: true });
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
    if (removed.packageDir && packageDirRemains) {
      const message = [
        'MCP server config was removed, but the managed package folder remains.',
        `Path: ${removed.packageDir}`,
        cleanupError ? `Error: ${cleanupError}` : ''
      ].filter(Boolean).join(' ');
      return {
        ok: false,
        removed: serverId,
        cleanupFailed: true,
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
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    return {
      ok: true,
      approvals: listPendingApprovals(dataRoot, workspaceId).map((approval) => ({
        id: approval.id,
        workspaceId: approval.workspaceId,
        sessionId: approval.sessionId,
        runId: approval.runId,
        operation: approval.operation,
        toolCallId: approval.toolCallId,
        toolName: approval.toolName,
        arguments: approval.arguments,
        cwd: approval.cwd,
        status: approval.status,
        request: approval.request,
        createdAt: approval.createdAt,
        summary: `${approval.operation}: ${JSON.stringify(approval.request || {}).slice(0, 240)}`
      }))
    };
  });

  ipcMain.handle('agentic:decide-approval', async (event, payload) => {
    const p = asObject(payload);
    const approvalId = asString(p, 'approvalId', '', 200).trim();
    if (!approvalId) throw new Error('approval_id_required');
    const approval = await decideApproval(dataRoot, approvalId, {
      approved: p.approved === true,
      reason: asString(p, 'reason', '', 500).trim(),
      decidedBy: 'renderer',
      createMcpClient
    });
    let continuation = null;
    if (p.approved === true && p.continue === true && approval?.decision?.execution) {
      try {
        const workspaceId = String(approval.workspaceId || '').trim();
        const workspace = workspaceId ? getAgenticWorkspace(dataRoot, workspaceId) : null;
        const appliedConfig = getAppliedConfig();
        const apiPaths = normalizeApiPaths(config?.apiPaths);
        if (workspace) {
          const requestedRunId = asString(p, 'runId', '', 160).trim() || String(approval.runId || '').trim();
          const runId = /^[A-Za-z0-9_.:-]{1,160}$/.test(requestedRunId)
            ? requestedRunId
            : `agentic_approval_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          const approvalContext = resolveAgenticApprovalRunContext(
            dataRoot,
            workspace,
            approval,
            asString(p, 'threadId', '', 256)
          );
          const threadId = approvalContext.threadId;
          const model = resolveAgenticThreadModel({
            workspaceRoot: workspace.root,
            threadId,
            requestedModel: asString(p, 'model', '', 256),
            previousModel: approvalContext.previousModel,
            fallbackModel: appliedConfig?.upstream?.model
          });
          const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
          const stream = p.stream === true || Boolean(streamRequestId);
          const body = {
            model,
            messages: buildAgenticApprovalResumePlaceholderMessages(),
            stream,
            metadata: {
              rag: { enabled: false },
              agentic: {
                enabled: true,
                workspace_id: workspace.id,
                max_steps: asPositiveInt(p, 'maxSteps', 30, 90)
              },
              thread_id: threadId,
              client_request_id: runId,
              approval_resume: buildAgenticApprovalResumeMetadata(approval)
            }
          };
          if (stream) {
            const resp = await longLivedFetch(localProviderChatUrl(appliedConfig, apiPaths), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${providerKey}`
              },
              body: JSON.stringify(body)
            });
            if (!resp.ok || !resp.body) {
              const text = await resp.text();
              let parsed;
              try {
                parsed = JSON.parse(text);
              } catch {
                parsed = { error: { message: text || 'stream_error' } };
              }
              continuation = {
                ok: false,
                runId,
                status: 'failed',
                httpStatus: resp.status,
                finalText: '',
                body: parsed
              };
            } else {
              const reader = resp.body.getReader();
              const decoder = new TextDecoder();
              let carry = '';
              let doneSent = false;
              let finalText = '';
              let approvalRequired = false;
              let agenticError = '';
              const streamEvents = [];
              const handleFrameLine = (line) => {
                if (!streamRequestId || !line) return;
                if (line === '[DONE]') {
                  doneSent = true;
                  event.sender.send('provider:chat-stream', { streamRequestId, done: true });
                  return;
                }
                try {
                  const parsed = JSON.parse(line);
                  const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
                  if (agentic) {
                    streamEvents.push(agentic);
                    if (agentic.type === 'tool_result' && agentic.output?.approval_required === true) {
                      approvalRequired = true;
                    }
                    agenticError = agenticEventErrorMessage(agentic) || agenticError;
                    event.sender.send('provider:chat-stream', { streamRequestId, agentic });
                  }
                  const deltaParts = streamDeltaParts(parsed);
                  if (deltaParts.reasoning) {
                    event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
                  }
                  if (deltaParts.content) {
                    finalText += deltaParts.content;
                    event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
                  }
                } catch {
                  agenticError = agenticError || 'invalid_sse_frame';
                  streamEvents.push({ type: 'stream_error', message: 'invalid_sse_frame', output: { ok: false, error: 'invalid_sse_frame' } });
                  event.sender.send('provider:chat-stream', { streamRequestId, error: 'invalid_sse_frame' });
                }
              };
              const consumeFrames = (chunkText) => {
                carry += chunkText;
                const shifted = shiftSseFrames(carry);
                carry = shifted.remaining;
                for (const frame of shifted.frames) {
                  const lines = extractSseDataLines(frame).map((line) => line.trim());
                  for (const line of lines) handleFrameLine(line);
                }
              };
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                consumeFrames(decoder.decode(value, { stream: true }));
              }
              consumeFrames(decoder.decode());
              if (streamRequestId && !doneSent) {
                event.sender.send('provider:chat-stream', { streamRequestId, done: true });
              }
              continuation = {
                ok: resp.ok,
                runId,
                status: agenticStreamStatus(resp.ok, approvalRequired, agenticError),
                httpStatus: resp.status,
                finalText: finalText.trim(),
                events: streamEvents,
                ...(agenticError ? { error: agenticError } : {})
              };
            }
          } else {
            const resp = await postJson(localProviderChatUrl(appliedConfig, apiPaths), {
            headers: {
              Authorization: `Bearer ${providerKey}`
            },
            body,
            timeoutMs: localProviderRequestTimeoutMs(appliedConfig)
          });
            const responseBody = await resp.json();
            continuation = {
              ok: resp.ok,
              runId,
              status: resp.ok ? (String(responseBody?.agentic?.status || '').trim() || 'completed') : 'failed',
              httpStatus: resp.status,
              finalText: String(responseBody?.choices?.[0]?.message?.content || '').trim(),
              body: responseBody
            };
          }
        }
      } catch (err) {
        continuation = {
          ok: false,
          error: err?.message || String(err || 'approval_continuation_failed')
        };
      }
    }
    return {
      ok: true,
      approval,
      continuation
    };
  });

  ipcMain.handle('agentic:resume-run', async (event, payload) => {
    const p = asObject(payload);
    const approvalId = asString(p, 'approvalId', '', 200).trim();
    if (!approvalId) throw new Error('approval_id_required');
    const approval = getApproval(dataRoot, approvalId);
    if (!approval) throw new Error('approval_not_found');
    if (approval.status !== 'approved') throw new Error('approval_not_approved');
    const workspaceId = String(approval.workspaceId || '').trim();
    const workspace = workspaceId ? getAgenticWorkspace(dataRoot, workspaceId) : null;
    if (!workspace) throw new Error('workspace_unknown');
    const appliedConfig = getAppliedConfig();
    const apiPaths = normalizeApiPaths(config?.apiPaths);
    const approvalContext = resolveAgenticApprovalRunContext(
      dataRoot,
      workspace,
      approval,
      asString(p, 'threadId', '', 256)
    );
    const previousRun = approvalContext.previousRun;
    const previousWorkspaceRun = approvalContext.previousWorkspaceRun;
    const threadId = approvalContext.threadId;
    const model = resolveAgenticThreadModel({
      workspaceRoot: workspace.root,
      threadId,
      requestedModel: asString(p, 'model', '', 256),
      previousModel: approvalContext.previousModel,
      fallbackModel: appliedConfig?.upstream?.model
    });
    const requestedRunId = asString(p, 'runId', '', 160).trim() || String(approval.runId || '').trim();
    const runId = /^[A-Za-z0-9_.:-]{1,160}$/.test(requestedRunId)
      ? requestedRunId
      : `agentic_resume_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    if (activeAgenticRuns.has(runId)) throw new Error('agentic_run_already_active');
    const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
    const stream = p.stream === true || Boolean(streamRequestId);
    const body = {
      model,
      messages: buildAgenticApprovalResumePlaceholderMessages(),
      stream,
      metadata: {
        rag: { enabled: false },
        agentic: {
          enabled: true,
          workspace_id: workspace.id,
          max_steps: asPositiveInt(p, 'maxSteps', 60, 90)
        },
        thread_id: threadId,
        client_request_id: runId,
        approval_resume: buildAgenticApprovalResumeMetadata(approval)
      }
    };
    const persistWorkspaceResumeRun = (result: any = {}, extra: any = {}) => {
      const completedAt = result.completedAt || new Date().toISOString();
      try {
        saveWorkspaceAgenticRun(workspace.root, {
          ...result,
          ...extra,
          runId,
          threadId,
          workspaceId: workspace.id,
          model,
          prompt: String(previousRun?.prompt || previousRun?.task || previousWorkspaceRun?.prompt || previousWorkspaceRun?.task || ''),
          rawPrompt: String(previousRun?.raw_prompt || previousRun?.rawPrompt || previousRun?.prompt || previousWorkspaceRun?.rawPrompt || previousWorkspaceRun?.raw_prompt || previousWorkspaceRun?.prompt || ''),
          raw_prompt: String(previousRun?.raw_prompt || previousRun?.rawPrompt || previousRun?.prompt || previousWorkspaceRun?.rawPrompt || previousWorkspaceRun?.raw_prompt || previousWorkspaceRun?.prompt || ''),
          startedAt: result.startedAt || completedAt,
          completedAt
        });
      } catch {
        // Workspace-local history must not break approval continuation.
      }
      return result;
    };
    const controller = new AbortController();
    const activeRun: any = {
      ok: true,
      runId,
      workspaceId: workspace.id,
      workspace: publicAgenticWorkspace(workspace),
      status: 'running',
      accepted: true,
      startedAt: new Date().toISOString(),
      controller
    };
    activeAgenticRuns.set(runId, activeRun);
    try {
      if (stream) {
      const resp = await longLivedFetch(localProviderChatUrl(appliedConfig, apiPaths), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${providerKey}`
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!resp.ok || !resp.body) {
        const text = await resp.text();
        let parsed;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { error: { message: text || 'stream_error' } };
        }
        return persistWorkspaceResumeRun({
          ok: false,
          runId,
          status: 'failed',
          httpStatus: resp.status,
          finalText: '',
          body: parsed
        });
      }
      const reader = resp.body.getReader();
      activeRun.reader = reader;
      const decoder = new TextDecoder();
      let carry = '';
      let doneSent = false;
      let finalText = '';
      let approvalRequired = false;
      let agenticError = '';
      const streamEvents = [];
      const handleFrameLine = (line) => {
        if (!streamRequestId || !line) return;
        if (line === '[DONE]') {
          doneSent = true;
          event.sender.send('provider:chat-stream', { streamRequestId, done: true });
          return;
        }
        try {
          const parsed = JSON.parse(line);
          const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
          if (agentic) {
            streamEvents.push(agentic);
            if (agentic.type === 'tool_result' && agentic.output?.approval_required === true) {
              approvalRequired = true;
            }
            agenticError = agenticEventErrorMessage(agentic) || agenticError;
            event.sender.send('provider:chat-stream', { streamRequestId, agentic });
          }
          const deltaParts = streamDeltaParts(parsed);
          if (deltaParts.reasoning) {
            event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
          }
          if (deltaParts.content) {
            finalText += deltaParts.content;
            event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
          }
        } catch {
          agenticError = agenticError || 'invalid_sse_frame';
          streamEvents.push({ type: 'stream_error', message: 'invalid_sse_frame', output: { ok: false, error: 'invalid_sse_frame' } });
          event.sender.send('provider:chat-stream', { streamRequestId, error: 'invalid_sse_frame' });
        }
      };
      const consumeFrames = (chunkText) => {
        carry += chunkText;
        const shifted = shiftSseFrames(carry);
        carry = shifted.remaining;
        for (const frame of shifted.frames) {
          const lines = extractSseDataLines(frame).map((line) => line.trim());
          for (const line of lines) handleFrameLine(line);
        }
      };
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        consumeFrames(decoder.decode(value, { stream: true }));
      }
      consumeFrames(decoder.decode());
      if (streamRequestId && !doneSent) {
        event.sender.send('provider:chat-stream', { streamRequestId, done: true });
      }
      return persistWorkspaceResumeRun({
        ok: resp.ok,
        runId,
        status: agenticStreamStatus(resp.ok, approvalRequired, agenticError),
        httpStatus: resp.status,
        finalText: finalText.trim(),
        events: streamEvents,
        ...(agenticError ? { error: agenticError } : {})
      });
      }
      const resp = await postJson(localProviderChatUrl(appliedConfig, apiPaths), {
      headers: {
        Authorization: `Bearer ${providerKey}`
      },
      body,
      signal: controller.signal,
      timeoutMs: localProviderRequestTimeoutMs(appliedConfig)
      });
      const responseBody = await resp.json();
      return persistWorkspaceResumeRun({
        ok: resp.ok,
        runId,
        status: resp.ok ? (String(responseBody?.agentic?.status || '').trim() || 'completed') : 'failed',
        httpStatus: resp.status,
        finalText: String(responseBody?.choices?.[0]?.message?.content || '').trim(),
        body: responseBody
      });
    } catch (err) {
      const cancelled = controller.signal.aborted || err?.name === 'AbortError';
      const errorEvent = cancelled
        ? { type: 'cancelled', message: 'agentic_run_cancelled', output: { ok: false, status: 'cancelled', error: 'agentic_run_cancelled' } }
        : createAgenticStreamErrorEvent(err, 'approval_continuation_failed');
      const error = String(errorEvent.message || 'approval_continuation_failed');
      if (streamRequestId) {
        event.sender.send('provider:chat-stream', {
          streamRequestId,
          error,
          errorDetails: errorEvent.output
        });
        event.sender.send('provider:chat-stream', { streamRequestId, done: true });
      }
      return persistWorkspaceResumeRun({
        ok: false,
        runId,
        status: cancelled ? 'cancelled' : 'failed',
        error,
        errorDetails: errorEvent.output,
        events: [errorEvent]
      });
    } finally {
      if (activeAgenticRuns.get(runId) === activeRun) activeAgenticRuns.delete(runId);
    }
  });

  ipcMain.handle('agentic:list-runs', async (_event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const threadId = asString(p, 'threadId', '', 256).trim();
    const limit = asPositiveInt(p, 'limit', 20, 100);
    if (workspaceId) {
      const workspace = getAgenticWorkspace(dataRoot, workspaceId);
      if (!workspace) throw new Error('workspace_unknown');
      const runs = listWorkspaceAgenticRuns(workspace.root, {
        threadId: p.threadScoped === true || p.thread_scoped === true ? threadId : '',
        limit
      }).map((run) => {
        if (String(run?.status || '').trim().toLowerCase() !== 'running') return run;
        const runId = String(run?.runId || run?.run_id || '').trim();
        const activeRun = runId ? activeAgenticRuns.get(runId) : null;
        if (activeRun && String(activeRun.workspaceId || '').trim() === workspace.id) return run;
        const completedAt = new Date().toISOString();
        return saveWorkspaceAgenticRun(workspace.root, {
          ...run,
          ok: false,
          status: 'failed',
          error: 'agentic_run_interrupted',
          statusDetail: 'agentic_run_interrupted',
          events: [
            ...(Array.isArray(run.events) ? run.events : []),
            {
              type: 'run_interrupted',
              message: 'agentic_run_interrupted',
              output: { ok: false, status: 'failed', error: 'agentic_run_interrupted' },
              createdAt: completedAt
            }
          ],
          completedAt,
          updatedAt: completedAt
        });
      });
      return {
        ok: true,
        runs
      };
    }
    return {
      ok: true,
      runs: createAgenticSessionStore(dataRoot).listRuns(threadId, limit, {
        includeEvents: false,
        includeMessages: false
      })
    };
  });

  ipcMain.handle('agentic:get-run', async (_event, payload) => {
    const p = asObject(payload);
    const runId = asString(p, 'runId', '', 160).trim();
    if (!runId) throw new Error('run_id_required');
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    if (workspaceId) {
      const workspace = getAgenticWorkspace(dataRoot, workspaceId);
      if (!workspace) throw new Error('workspace_unknown');
      return {
        ok: true,
        run: getWorkspaceAgenticRun(workspace.root, runId, {
          threadId: asString(p, 'threadId', '', 256).trim()
        })
      };
    }
    const run = createAgenticSessionStore(dataRoot).getRun(runId, {
      threadId: asString(p, 'threadId', '', 256).trim(),
      includeEvents: true,
      includeMessages: true,
      messageLimit: 1000
    });
    return {
      ok: true,
      run
    };
  });

  ipcMain.handle('agentic:start-run', async (event, payload) => {
    const p = asObject(payload);
    const workspaceId = asString(p, 'workspaceId', '', 160).trim();
    const rawPrompt = asString(p, 'prompt', '', 20000).trim();
    const agenticCommand = resolveAgenticCommand(rawPrompt);
    const prompt = agenticCommand ? agenticCommand.prompt : rawPrompt;
    const agenticSkillNames = agenticCommand && Array.isArray(agenticCommand.skillNames)
      ? agenticCommand.skillNames
      : [];
    if (!workspaceId) throw new Error('workspace_required');
    const workspace = getAgenticWorkspace(dataRoot, workspaceId);
    if (!workspace) throw new Error('workspace_unknown');
    if (!rawPrompt) throw new Error('prompt_required');
    touchAgenticWorkspace(dataRoot, workspaceId);
    const appliedConfig = getAppliedConfig();
    const apiPaths = normalizeApiPaths(config?.apiPaths);
    const threadId = asString(p, 'threadId', 'agentic', 256).trim() || 'agentic';
    const model = resolveAgenticThreadModel({
      workspaceRoot: workspace.root,
      threadId,
      requestedModel: asString(p, 'model', '', 256),
      fallbackModel: appliedConfig?.upstream?.model
    });
    const requestedRunId = asString(p, 'runId', '', 160).trim();
    const runId = /^[A-Za-z0-9_.:-]{1,160}$/.test(requestedRunId)
      ? requestedRunId
      : `agentic_run_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    if (activeAgenticRuns.has(runId)) throw new Error('agentic_run_already_active');
    const startedAt = new Date().toISOString();
    const controller = new AbortController();
    let resolveRunSettled = null;
    const runSettled = new Promise((resolve) => {
      resolveRunSettled = resolve;
    });
    const run: any = {
      ok: true,
      runId,
      workspaceId,
      workspace: publicAgenticWorkspace(workspace),
      threadId,
      model,
      status: 'running',
      accepted: true,
      startedAt,
      controller,
      settled: runSettled,
      resolveSettled: resolveRunSettled
    };
    activeAgenticRuns.set(runId, run);
    const streamedAgenticEvents = [];
    try {
      const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
      const stream = p.stream === true || Boolean(streamRequestId);
      const requestAttachments = sanitizeAgenticAttachmentList(p.attachments);
      const currentContent = stripAgenticSlashCommandFromContent(
        normalizeAgenticUserContent(p.userContent, rawPrompt)
      );
      const messages = buildAgenticConversationMessages(dataRoot, threadId, prompt, {
        workspaceRoot: workspace.root,
        currentContent
      });
      const body = {
        model,
        messages,
        stream,
        metadata: {
          rag: { enabled: false },
          agentic: {
            enabled: true,
            workspace_id: workspaceId,
            max_steps: asPositiveInt(p, 'maxSteps', 60, 90),
            ...(p.longForm === true || p.long_form === true ? { long_form: true } : {}),
            ...(agenticCommand ? {
              command: agenticCommand,
              command_name: agenticCommand.command,
              mode: agenticCommand.mode,
              skill_names: agenticSkillNames
            } : {})
          },
          thread_id: threadId,
          client_request_id: runId,
          ...(requestAttachments.length ? { attachments: requestAttachments } : {})
        }
      };
      saveWorkspaceAgenticRun(workspace.root, {
        ok: true,
        runId,
        threadId,
        workspaceId,
        model,
        status: 'running',
        prompt,
        rawPrompt,
        raw_prompt: rawPrompt,
        ...(agenticCommand ? {
          agenticCommand,
          agentic_command: agenticCommand,
          commandName: agenticCommand.command,
          command_name: agenticCommand.command,
          skillNames: agenticSkillNames,
          skill_names: agenticSkillNames
        } : {}),
        startedAt,
        completedAt: startedAt
      });
      const persistWorkspaceRun = (result: any = {}, extra: any = {}) => {
        const record = {
          ...result,
          ...extra,
          runId,
          threadId,
          workspaceId,
          model,
          prompt,
          rawPrompt,
          raw_prompt: rawPrompt,
          ...(agenticCommand ? {
            agenticCommand,
            agentic_command: agenticCommand,
            commandName: agenticCommand.command,
            command_name: agenticCommand.command,
            skillNames: agenticSkillNames,
            skill_names: agenticSkillNames
          } : {}),
          startedAt: result.startedAt || startedAt,
          completedAt: result.completedAt || new Date().toISOString()
        };
        try {
          saveWorkspaceAgenticRun(workspace.root, record);
        } catch {
          // Workspace-local history must not break the agent run result.
        }
        return agenticCommand ? {
          ...result,
          agenticCommand,
          agentic_command: agenticCommand
        } : result;
      };
      if (stream) {
        const resp = await longLivedFetch(localProviderChatUrl(appliedConfig, apiPaths), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${providerKey}`
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });
        if (!resp.ok || !resp.body) {
          const text = await resp.text();
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = { error: { message: text || 'stream_error' } };
          }
          return persistWorkspaceRun({
            ok: false,
            runId,
            workspaceId,
            workspace: publicAgenticWorkspace(workspace),
            status: 'failed',
            httpStatus: resp.status,
            body: parsed,
            startedAt,
            completedAt: new Date().toISOString()
          });
        }
        const reader = resp.body.getReader();
        run.reader = reader;
        const decoder = new TextDecoder();
        let carry = '';
        let doneSent = false;
        let finalText = '';
        let approvalRequired = false;
        let agenticError = '';
        const streamEvents = streamedAgenticEvents;
        const handleFrameLine = (line) => {
          if (!streamRequestId || !line) return;
          if (line === '[DONE]') {
            doneSent = true;
            event.sender.send('provider:chat-stream', { streamRequestId, done: true });
            return;
          }
          try {
            const parsed = JSON.parse(line);
            const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
            if (agentic) {
              streamEvents.push(agentic);
              if (agentic.type === 'tool_result' && agentic.output?.approval_required === true) {
                approvalRequired = true;
              }
              agenticError = agenticEventErrorMessage(agentic) || agenticError;
              event.sender.send('provider:chat-stream', { streamRequestId, agentic });
            }
            const deltaParts = streamDeltaParts(parsed);
            if (deltaParts.reasoning) {
              event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
            }
            if (deltaParts.content) {
              finalText += deltaParts.content;
              event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
            }
          } catch {
            agenticError = agenticError || 'invalid_sse_frame';
            streamEvents.push({ type: 'stream_error', message: 'invalid_sse_frame', output: { ok: false, error: 'invalid_sse_frame' } });
            event.sender.send('provider:chat-stream', { streamRequestId, error: 'invalid_sse_frame' });
          }
        };
        const consumeFrames = (chunkText) => {
          carry += chunkText;
          const shifted = shiftSseFrames(carry);
          carry = shifted.remaining;
          for (const frame of shifted.frames) {
            const lines = extractSseDataLines(frame).map((line) => line.trim());
            for (const line of lines) handleFrameLine(line);
          }
        };
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          consumeFrames(decoder.decode(value, { stream: true }));
        }
        consumeFrames(decoder.decode());
        if (streamRequestId && !doneSent) {
          event.sender.send('provider:chat-stream', { streamRequestId, done: true });
        }
        return persistWorkspaceRun({
          ok: resp.ok,
          runId,
          workspaceId,
          workspace: publicAgenticWorkspace(workspace),
          status: agenticStreamStatus(resp.ok, approvalRequired, agenticError),
          httpStatus: resp.status,
          finalText: finalText.trim(),
          events: streamEvents,
          ...(agenticError ? { error: agenticError } : {}),
          startedAt,
          completedAt: new Date().toISOString()
        });
      }
      const resp = await postJson(localProviderChatUrl(appliedConfig, apiPaths), {
        headers: {
          Authorization: `Bearer ${providerKey}`
        },
        body,
        signal: controller.signal,
        timeoutMs: localProviderRequestTimeoutMs(appliedConfig)
      });
      const responseBody = await resp.json();
      const finalText = String(responseBody?.choices?.[0]?.message?.content || '').trim();
      const agenticStatus = String(responseBody?.agentic?.status || '').trim();
      return persistWorkspaceRun({
        ok: resp.ok,
        runId,
        workspaceId,
        workspace: publicAgenticWorkspace(workspace),
        status: resp.ok ? (agenticStatus || 'completed') : 'failed',
        httpStatus: resp.status,
        finalText,
        body: responseBody,
        startedAt,
        completedAt: new Date().toISOString()
      });
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        try {
          saveWorkspaceAgenticRun(workspace.root, {
            ok: false,
            runId,
            threadId: asString(p, 'threadId', 'agentic', 256).trim() || 'agentic',
            workspaceId,
            model,
            prompt,
            rawPrompt,
            raw_prompt: rawPrompt,
            ...(agenticCommand ? {
              agenticCommand,
              agentic_command: agenticCommand,
              commandName: agenticCommand.command,
              command_name: agenticCommand.command,
              skillNames: agenticSkillNames,
              skill_names: agenticSkillNames
            } : {}),
            status: 'cancelled',
            error: 'agentic_run_cancelled',
            events: streamedAgenticEvents,
            startedAt,
            completedAt: new Date().toISOString()
          });
        } catch {
          // Workspace-local history must not break cancellation.
        }
        return {
          ok: false,
          runId,
          workspaceId,
          status: 'cancelled',
          error: 'agentic_run_cancelled',
          events: streamedAgenticEvents,
          ...(agenticCommand ? {
            agenticCommand,
            agentic_command: agenticCommand
          } : {}),
          startedAt,
          completedAt: new Date().toISOString()
        };
      }
      const errorEvent = createAgenticStreamErrorEvent(err, 'agentic_run_failed');
      const errorMessage = String(errorEvent.message || 'agentic_run_failed');
      const threadId = asString(p, 'threadId', 'agentic', 256).trim() || 'agentic';
      const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
      const completedAt = new Date().toISOString();
      if (streamRequestId) {
        event.sender.send('provider:chat-stream', {
          streamRequestId,
          error: errorMessage,
          errorDetails: errorEvent.output
        });
        event.sender.send('provider:chat-stream', { streamRequestId, done: true });
      }
      try {
        saveWorkspaceAgenticRun(workspace.root, {
          ok: false,
          runId,
          threadId,
          workspaceId,
          model,
          prompt,
          rawPrompt,
          raw_prompt: rawPrompt,
          ...(agenticCommand ? {
            agenticCommand,
            agentic_command: agenticCommand,
            commandName: agenticCommand.command,
            command_name: agenticCommand.command,
            skillNames: agenticSkillNames,
            skill_names: agenticSkillNames
          } : {}),
          status: 'failed',
          error: errorMessage,
          errorDetails: errorEvent.output,
          events: [errorEvent],
          startedAt,
          completedAt
        });
      } catch {
        // Workspace-local history must not mask the original stream failure.
      }
      return {
        ok: false,
        runId,
        workspaceId,
        workspace: publicAgenticWorkspace(workspace),
        status: 'failed',
        error: errorMessage,
        errorDetails: errorEvent.output,
        events: [errorEvent],
        ...(agenticCommand ? {
          agenticCommand,
          agentic_command: agenticCommand
        } : {}),
        startedAt,
        completedAt
      };
    } finally {
      run.resolveSettled?.();
      if (activeAgenticRuns.get(runId) === run) activeAgenticRuns.delete(runId);
    }
  });

  ipcMain.handle('agentic:cancel-run', async (_event, payload) => {
    const p = asObject(payload);
    const runId = asString(p, 'runId', '', 160).trim();
    if (!runId) return { ok: false, reason: 'run_id_required' };
    const run = activeAgenticRuns.get(runId);
    if (!run) return { ok: false, runId, reason: 'no_active_run' };
    const canceledAt = new Date().toISOString();
    run.controller?.abort?.('agentic_run_cancelled');
    if (run.reader && typeof run.reader.cancel === 'function') {
      try {
        await run.reader.cancel('agentic_run_cancelled');
      } catch {
        // Reader cancellation is best-effort after abort.
      }
    }
    run.status = 'cancelled';
    run.canceledAt = canceledAt;
    if (run.settled && typeof run.settled.then === 'function') {
      await Promise.race([
        run.settled,
        new Promise((resolve) => setTimeout(resolve, 5000))
      ]);
    }
    if (activeAgenticRuns.get(runId) === run) activeAgenticRuns.delete(runId);
    return {
      ok: true,
      runId,
      status: 'cancelled',
      canceledAt
    };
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
    if (shouldResetEmbeddingHostForConfigSave(getAppliedConfig(), candidateConfig)) {
      resetEmbeddingHost('embedding_config_saved');
    }
    const deviceProbe = await settleSavedEmbeddingDevice(candidateConfig);
    const savedConfig = saveRuntimeConfig(dataRoot, deviceProbe.config);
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
    const body = asObject(payload);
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
          maxOutputTokens: body.max_tokens,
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
    const body = asObject(payload);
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
      const appliedConfig = getAppliedConfig();
      const apiPaths = normalizeApiPaths(config?.apiPaths);
      const requestUrl = localProviderChatUrl(appliedConfig, apiPaths);
      if (!requestBody.stream) {
        const resp = await postJson(requestUrl, {
          headers: {
            Authorization: `Bearer ${providerKey}`
          },
          body: requestBody,
          signal: controller.signal,
          timeoutMs: localProviderRequestTimeoutMs(appliedConfig)
        });
        return {
          status: resp.status,
          body: await resp.json(),
          ragTrace: decodeRagTraceHeader(resp.headers.get('x-rag-trace'))
        };
      }

      const resp = await longLivedFetch(requestUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${providerKey}`
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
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
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunkText = decoder.decode(value, { stream: true });
        appendStreamPreview(chunkText);
        carry += chunkText;

        const shifted = shiftSseFrames(carry);
        carry = shifted.remaining;
        for (const frame of shifted.frames) {
          const lines = extractSseDataLines(frame).map((line) => line.trim());

          for (const line of lines) {
            if (!streamRequestId) continue;
            if (!line) continue;
            if (line === '[DONE]') {
              doneSent = true;
              event.sender.send('provider:chat-stream', { streamRequestId, done: true });
              continue;
            }
            try {
              const parsed = JSON.parse(line);
              const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
              if (agentic && streamRequestId) {
                event.sender.send('provider:chat-stream', { streamRequestId, agentic });
              }
              const deltaParts = streamDeltaParts(parsed);
              if (deltaParts.reasoning) {
                event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
              }
              if (deltaParts.content) {
                event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
              }
            } catch {
              event.sender.send('provider:chat-stream', {
                streamRequestId,
                error: 'invalid_sse_frame'
              });
            }
          }
        }
      }
      const flushedText = decoder.decode();
      appendStreamPreview(flushedText);
      carry += flushedText;
      const flushed = shiftSseFrames(carry);
      carry = flushed.remaining;
      for (const frame of flushed.frames) {
        const lines = extractSseDataLines(frame).map((line) => line.trim());
        for (const line of lines) {
          if (!streamRequestId) continue;
          if (!line) continue;
          if (line === '[DONE]') {
            doneSent = true;
            event.sender.send('provider:chat-stream', { streamRequestId, done: true });
            continue;
          }
          try {
            const parsed = JSON.parse(line);
            const agentic = parsed?.agentic_event || parsed?.choices?.[0]?.delta?.agentic_event;
            if (agentic && streamRequestId) {
              event.sender.send('provider:chat-stream', { streamRequestId, agentic });
            }
            const deltaParts = streamDeltaParts(parsed);
            if (deltaParts.reasoning) {
              event.sender.send('provider:chat-stream', { streamRequestId, reasoning: deltaParts.reasoning });
            }
            if (deltaParts.content) {
              event.sender.send('provider:chat-stream', { streamRequestId, delta: deltaParts.content });
            }
          } catch {
            event.sender.send('provider:chat-stream', {
              streamRequestId,
              error: 'invalid_sse_frame'
            });
          }
        }
      }
      if (streamRequestId && !doneSent) {
        event.sender.send('provider:chat-stream', { streamRequestId, done: true });
      }
      return { status: resp.status, sse: ssePreview, sseTruncated, streamBytes, ragTrace };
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
      const message = String(err?.message || err || 'provider_fetch_failed').trim() || 'provider_fetch_failed';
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
    const hasExplicitPayload = Object.keys(p).length > 0;
    const profileId = asString(p, 'profileId', getUpstreamProfileId(), 128).trim() || 'default';
    const baseUrl = asString(p, 'baseUrl', config?.upstream?.baseUrl || '', 8192).trim();
    const explicitToken = asString(p, 'token', '', 32768).trim();
    const explicitApiPaths = asObject(p.apiPaths);
    const apiPaths = Object.keys(explicitApiPaths).length ? explicitApiPaths : config?.apiPaths;
    const fallbackModels = fallbackModelCatalog(config?.upstream?.model);

    if (!baseUrl) {
      return {
        models: fallbackModels,
        sourceUrl: '',
        fallbackReason: 'missing',
        error: ''
      };
    }

    const token = hasExplicitPayload
      ? explicitToken || String(config?.upstream?.token || loadOpenWebUiToken(dataRoot, profileId) || '')
      : getUpstreamToken();
    try {
      const result = await fetchModelCatalog({
        baseUrl,
        token,
        timeoutMs: config.provider.upstreamTimeoutMs,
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
        error: String(err?.message || err || 'model_catalog_fetch_failed')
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
    return {
      ...wikiStats(dataRoot, appliedConfig),
      embeddingHostTelemetry: typeof getEmbeddingHostTelemetry === 'function'
        ? getEmbeddingHostTelemetry(appliedConfig)
        : null,
      vectorDrainHost: typeof getWikiVectorDrainHostStatus === 'function'
        ? getWikiVectorDrainHostStatus()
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
    }, getAppliedConfig());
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
    }, getAppliedConfig());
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
    return updateWikiDoc(dataRoot, id, patch, getAppliedConfig());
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
    return moveWikiDoc(dataRoot, id, input, getAppliedConfig());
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
    return moveAndUpdateWikiDoc(dataRoot, id, input, getAppliedConfig());
  });

  ipcMain.handle('wiki:bulk-move-docs', async (_event, payload) => {
    const p = asObject(payload);
    const paths = asStringArray(p, 'paths', 500, 1024) || [];
    ensureWikiInitialized();
    return moveWikiDocs(dataRoot, {
      layer: asString(p, 'layer', 'wiki', 64).trim() || 'wiki',
      paths,
      targetFolder: asString(p, 'targetFolder', '', 1024).trim() || asString(p, 'target_folder', '', 1024).trim()
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:reorder-docs', async (_event, payload) => {
    const p = asObject(payload);
    const rawItems = Array.isArray(p.items) ? p.items.slice(0, 500) : [];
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

  ipcMain.handle('wiki:add-raw-source', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return addRawSource(dataRoot, {
      title: asString(p, 'title', '', 512).trim(),
      path: asString(p, 'path', '', 1024).trim(),
      sourceUri: asString(p, 'sourceUri', '', 4096).trim() || asString(p, 'source_uri', '', 4096).trim(),
      summary: asString(p, 'summary', '', 4096),
      bodyMarkdown: asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024) || asString(p, 'text', '', 2 * 1024 * 1024),
      tags: asStringArray(p, 'tags', 32, 128) || []
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:replace-raw-source', async (_event, payload) => {
    const p = asObject(payload);
    const sourcePath = asString(p, 'path', '', 1024).trim();
    if (!sourcePath) throw new Error('source_path_required');
    ensureWikiInitialized();
    const input: any = {
      path: sourcePath,
      title: asString(p, 'title', '', 512).trim(),
      sourceUri: asString(p, 'sourceUri', '', 4096).trim() || asString(p, 'source_uri', '', 4096).trim(),
      summary: asString(p, 'summary', '', 4096),
      bodyMarkdown: asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024) || asString(p, 'text', '', 2 * 1024 * 1024),
      tags: asStringArray(p, 'tags', 32, 128) || [],
      editOrigin: asString(p, 'editOrigin', '', 64).trim() || asString(p, 'edit_origin', '', 64).trim() || 'human',
      changeSummary: asString(p, 'changeSummary', '', 1024).trim() || asString(p, 'change_summary', '', 1024).trim() || 'source revision'
    };
    if (hasPayloadKey(p, 'expectedSourceRevision') || hasPayloadKey(p, 'expected_source_revision')) {
      input.expectedSourceRevision = hasPayloadKey(p, 'expectedSourceRevision')
        ? asPositiveInt(p, 'expectedSourceRevision', 1, 1000000)
        : asPositiveInt(p, 'expected_source_revision', 1, 1000000);
    }
    if (hasPayloadKey(p, 'baseContentHash') || hasPayloadKey(p, 'base_content_hash')) {
      input.baseContentHash = asString(p, 'baseContentHash', '', 128).trim() || asString(p, 'base_content_hash', '', 128).trim();
    }
    return replaceRawSource(dataRoot, input, getAppliedConfig());
  });

  ipcMain.handle('wiki:suggest-split', async (_event, payload) => {
    const p = asObject(payload);
    return suggestSplit({
      bodyMarkdown: asString(p, 'bodyMarkdown', '', 2 * 1024 * 1024) || asString(p, 'text', '', 2 * 1024 * 1024)
    });
  });

  ipcMain.handle('wiki:materialize-raw-source', async (event, payload) => {
    const p = asObject(payload);
    const rawDocId = asString(p, 'rawDocId', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
    if (!rawDocId) throw new Error('raw_doc_id_required');
    ensureWikiInitialized();
    const controller = new AbortController();
    const requestState = {
      controller,
      rawDocId,
      senderId: event.sender.id
    };
    if (streamRequestId) {
      if (activeWikiMaterializeByStreamRequestId.has(streamRequestId)) {
        throw new Error('wiki_materialize_request_already_active');
      }
      activeWikiMaterializeByStreamRequestId.set(streamRequestId, requestState);
    }
    const upstreamConfig = {
      ...buildRagWorkerUpstreamConfig(),
      signal: controller.signal,
      onDelta: streamRequestId
        ? (delta) => {
            if (controller.signal.aborted) return;
            event.sender.send('wiki:materialize-stream', {
              streamRequestId,
              path: rawDocId,
              ...asObject(delta)
            });
          }
        : undefined
    };
    try {
      const out = await materializeRawSourceWithLlm(dataRoot, { ...p, rawDocId }, getAppliedConfig(), upstreamConfig);
      if (controller.signal.aborted) {
        const abortErr: any = new Error(String(controller.signal.reason || 'renderer_canceled'));
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (streamRequestId) event.sender.send('wiki:materialize-stream', { streamRequestId, path: rawDocId, done: true });
      return out;
    } catch (err) {
      const canceled = controller.signal.aborted || err?.name === 'AbortError';
      const cancelReason = canceled
        ? String(controller.signal.reason || err?.message || 'renderer_canceled').trim() || 'renderer_canceled'
        : '';
      if (streamRequestId) {
        if (canceled) {
          event.sender.send('wiki:materialize-stream', {
            streamRequestId,
            path: rawDocId,
            canceled: true,
            reason: cancelReason,
            done: true
          });
        } else {
          event.sender.send('wiki:materialize-stream', {
            streamRequestId,
            path: rawDocId,
            error: String(err?.message || err || 'materialize_failed'),
            done: true
          });
        }
      }
      if (canceled) {
        const abortErr: any = new Error(`wiki_materialize_canceled:${cancelReason}`);
        abortErr.name = 'AbortError';
        abortErr.code = 'wiki_materialize_canceled';
        throw abortErr;
      }
      throw err;
    } finally {
      if (
        streamRequestId &&
        activeWikiMaterializeByStreamRequestId.get(streamRequestId) === requestState
      ) {
        activeWikiMaterializeByStreamRequestId.delete(streamRequestId);
      }
    }
  });

  ipcMain.handle('wiki:cancel-materialize', async (event, payload) => {
    const p = asObject(payload);
    const streamRequestId = asString(p, 'streamRequestId', '', 128).trim();
    if (!streamRequestId) {
      return {
        ok: false,
        canceled: false,
        reason: 'stream_request_id_required'
      };
    }
    const requestState = activeWikiMaterializeByStreamRequestId.get(streamRequestId);
    if (!requestState) {
      return {
        ok: false,
        canceled: false,
        streamRequestId,
        reason: 'not_active'
      };
    }
    if (requestState.senderId !== event.sender.id) {
      return {
        ok: false,
        canceled: false,
        streamRequestId,
        reason: 'request_owner_mismatch'
      };
    }
    const alreadyCanceled = requestState.controller.signal.aborted;
    if (!alreadyCanceled) {
      const reason = asString(p, 'reason', 'renderer_canceled', 128).trim() || 'renderer_canceled';
      requestState.controller.abort(reason);
    }
    return {
      ok: true,
      canceled: true,
      alreadyCanceled,
      streamRequestId,
      path: requestState.rawDocId,
      reason: String(requestState.controller.signal.reason || 'renderer_canceled')
    };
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

  ipcMain.handle('wiki:list-revisions', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    if (!id) throw new Error('wiki_doc_id_required');
    ensureWikiInitialized();
    return listWikiRevisions(dataRoot, {
      id,
      path: id,
      limit: asPositiveInt(p, 'limit', 100, 1000)
    }, getAppliedConfig());
  });

  ipcMain.handle('wiki:restore-revision', async (_event, payload) => {
    const p = asObject(payload);
    const id = asString(p, 'id', '', 1024).trim() || asString(p, 'path', '', 1024).trim();
    const revision = asPositiveInt(p, 'revision', 0, 1000000);
    if (!id) throw new Error('wiki_doc_id_required');
    if (!revision) throw new Error('wiki_revision_required');
    ensureWikiInitialized();
    return restoreWikiRevision(dataRoot, {
      id,
      path: id,
      revision,
      baseContentHash: asString(p, 'baseContentHash', '', 128).trim()
        || asString(p, 'base_content_hash', '', 128).trim(),
      editOrigin: 'human_restore',
      changeSummary: asString(p, 'changeSummary', '', 1024).trim()
        || asString(p, 'change_summary', '', 1024).trim()
        || `restore revision ${revision}`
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

  ipcMain.handle('wiki:search', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    return searchWikiDocs(dataRoot, {
      query: asString(p, 'query', '', 512).trim(),
      limit: asPositiveInt(p, 'limit', 20, 100),
      semantic: p.semantic !== false,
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
    return exportKbZip(dataRoot, { zipPath }, getAppliedConfig());
  });

  ipcMain.handle('wiki:prewarm-embedding', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    if (typeof prewarmEmbeddingHost !== 'function') {
      return { ok: false, skipped: true, reason: 'embedding_host_prewarm_unavailable', warmed: false };
    }
    return prewarmEmbeddingHost(wikiVectorWorkerConfig(), {
      force: p.force === true,
      timeoutMs: asPositiveInt(p, 'timeoutMs', 60000, 10 * 60 * 1000)
    });
  });

  ipcMain.handle('wiki:retry-vector-sync', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 1, 256)
      : 0;
    return vectorWorkerCoordinator.run((appliedConfig) => runWikiVectorWorkerOnce({
      mode: 'retry',
      dataRoot,
      wikiConfig: wikiVectorWorkerConfig(appliedConfig),
      limit: asPositiveInt(p, 'limit', 1000, 1000),
      ...(batchSize ? { batchSize } : {}),
      preferDocId: asString(p, 'preferDocId', '', 128).trim() || asString(p, 'docId', '', 128).trim(),
      progressTotal: asPositiveInt(p, 'limit', 1000, 1000)
    }));
  });

  ipcMain.handle('wiki:rebuild-vector-index', async (_event, payload) => {
    ensureWikiInitialized();
    const p = asObject(payload);
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    return vectorWorkerCoordinator.run((appliedConfig) => runWikiVectorWorkerOnce({
      mode: 'rebuild',
      dataRoot,
      wikiConfig: wikiVectorWorkerConfig(appliedConfig),
      ...(batchSize ? { batchSize } : {}),
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true,
      progressIntervalMs: 500
    }));
  });

  ipcMain.handle('job:start-wiki-vector-drain', async () => {
    ensureWikiInitialized();
    const coordination = await vectorWorkerCoordinator.begin();
    try {
      const stats = wikiStats(dataRoot, coordination.appliedConfig);
      const queueTotal = Math.max(0, Math.floor(Number(stats?.vectorQueue?.total ?? stats?.vectorPending ?? 0) || 0));
      if (queueTotal <= 0) {
        coordination.finalize();
        return { ok: true, skipped: true, reason: 'queue_empty', job_id: '' };
      }
      const batchSize = wikiVectorWorkerBatchSize(coordination.appliedConfig);
      return startManagedWorkerJob({
        kind: 'wiki_vector_drain',
        payload: {
          kind: 'wiki_vector_drain',
          limit: queueTotal,
          batchSize
        },
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: queueTotal, unit: 'docs', batchSize },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: queueTotal }
        },
        startWorker: startWikiVectorSyncWorker,
        workerData: (jobId) => ({
          mode: 'retry',
          dataRoot,
          wikiConfig: wikiVectorWorkerConfig(coordination.appliedConfig),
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
        errorCode: 'wiki_vector_drain_failed',
        workerErrorFallback: 'wiki_vector_drain_worker_error',
        exitFallback: 'wiki_vector_drain_worker_exited_without_result'
      });
    } catch (err) {
      coordination.finalize();
      throw err;
    }
  });

  ipcMain.handle('job:start-wiki-vector-rebuild', async (_event, payload) => {
    const p = asObject(payload);
    ensureWikiInitialized();
    const batchSize = hasPayloadKey(p, 'batchSize') || hasPayloadKey(p, 'batch_size')
      ? asPositiveInt(p, hasPayloadKey(p, 'batchSize') ? 'batchSize' : 'batch_size', 64, 256)
      : 0;
    const jobPayload: any = {
      kind: 'wiki_vector_rebuild',
      batchSize: batchSize || undefined,
      forceFullRebuild: p.forceFullRebuild === true || p.force_full_rebuild === true
    };
    const coordination = await vectorWorkerCoordinator.begin();
    try {
      return startManagedWorkerJob({
        kind: 'wiki_vector_rebuild',
        payload: jobPayload,
        initialStatus: 'running',
        initialExtras: {
          phase: 'queued',
          progress: { current: 0, total: 0, unit: 'docs' },
          stats: { processed: 0, failed: 0, skipped: 0, remaining: 0 }
        },
        startWorker: startWikiVectorSyncWorker,
        workerData: (jobId) => ({
          mode: 'rebuild',
          dataRoot,
          wikiConfig: wikiVectorWorkerConfig(coordination.appliedConfig),
          jobId,
          ...(batchSize ? { batchSize } : {}),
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
        errorCode: 'wiki_vector_rebuild_failed',
        workerErrorFallback: 'wiki_vector_rebuild_worker_error',
        exitFallback: 'wiki_vector_rebuild_worker_exited_without_result'
      });
    } catch (err) {
      coordination.finalize();
      throw err;
    }
  });

  ipcMain.handle('job:start-wiki-import', async (_event, payload) => {
    const p = asObject(payload);
    const folderPath = asString(p, 'folderPath', '', 4096).trim() || asString(p, 'folder_path', '', 4096).trim();
    const targetMode = asString(p, 'targetMode', 'folder_name', 64).trim() || 'folder_name';
    const targetPath = asString(p, 'targetPath', '', 1024).trim() || asString(p, 'target_path', '', 1024).trim();
    const conflictPolicy = asString(p, 'conflictPolicy', 'skip', 64).trim() || 'skip';
    if (!folderPath) throw new Error('markdown_import_folder_required');
    if (!new Set(['folder_name', 'custom']).has(targetMode)) throw new Error('invalid_payload:targetMode');
    if (targetMode === 'custom' && !targetPath) throw new Error('target_path_required');
    if (!new Set(['skip', 'overwrite', 'rename']).has(conflictPolicy)) {
      throw new Error('invalid_payload:conflictPolicy');
    }
    ensureWikiInitialized();
    const initialExtras = {
      phase: 'queued',
      progress: { current: 0, total: 0, unit: 'files' },
      stats: { scanned: 0, imported: 0, created: 0, updated: 0, skipped: 0, renamed: 0 }
    };
    const completedExtras = (result) => ({
      phase: 'completed',
      progress: {
        current: Number(result?.stats?.scanned || result?.stats?.imported || 0),
        total: Number(result?.stats?.scanned || 0),
        unit: 'files'
      },
      stats: result?.stats || null,
      meta: {
        base_wiki_path: String(result?.baseWikiPath || ''),
        imported_paths: Array.isArray(result?.importedPaths) ? result.importedPaths.slice(0, 20) : []
      }
    });

    if (isMemoryWikiConfig(getAppliedConfig()?.wiki)) {
      const payload = { folderPath, targetMode, targetPath, conflictPolicy };
      const jobId = jobs.startJob('wiki_import', payload);
      jobs.setStatus(jobId, 'running', '', initialExtras);
      setImmediate(() => {
        try {
          const result = importMarkdownFolder(dataRoot, {
            folderPath,
            targetMode,
            targetPath,
            conflictPolicy,
            onStatus: (row) => applyDetailedWorkerStatus(jobId, { type: 'status', ...row }),
            shouldCancel: () => jobs.isCancelRequested(jobId)
          }, getAppliedConfig());
          jobs.setResult(jobId, result);
          jobs.setStatus(
            jobId,
            jobs.isCancelRequested(jobId) ? 'canceled' : 'completed',
            '',
            jobs.isCancelRequested(jobId) ? { phase: 'canceled' } : completedExtras(result)
          );
        } catch (err) {
          if (isJobCanceledError(err) || jobs.isCancelRequested(jobId)) {
            jobs.setStatus(jobId, 'canceled', '', { phase: 'canceled' });
            return;
          }
          const e = normalizeError(err, 'wiki_import_worker_failed');
          jobs.setStatus(jobId, 'failed', `${e.code}:${e.message}`, { phase: 'failed' });
        }
      });
      return { job_id: jobId };
    }

    return startManagedWorkerJob({
      kind: 'wiki_import',
      payload: {
        folderPath,
        targetMode,
        targetPath: targetMode === 'custom' ? targetPath : '',
        conflictPolicy
      },
      initialStatus: 'running',
      initialExtras,
      startWorker: startWikiImportWorker,
      workerData: () => ({
        dataRoot,
        folderPath,
        targetMode,
        targetPath,
        conflictPolicy,
        wikiConfig: fileModeManualVectorConfig(getAppliedConfig())
      }),
      errorCode: 'wiki_import_worker_failed',
      workerErrorFallback: 'wiki_import_worker_error',
      exitFallback: 'wiki_import_worker_exited_without_result',
      onStatus: applyDetailedWorkerStatus,
      completedExtras,
      onResult: () => {
        const pending = Number(wikiStats(dataRoot, getAppliedConfig())?.vectorPending || 0);
        if (pending > 0) scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, pending), delayMs: 25 }, getAppliedConfig());
      },
      canceledExtras: { phase: 'canceled' },
      failedExtras: { phase: 'failed' }
    });
  });

  ipcMain.handle('job:start-wiki-kb-import', async (_event, payload) => {
    const p = asObject(payload);
    const zipPath = asString(p, 'zipPath', '', 4096).trim() || asString(p, 'zip_path', '', 4096).trim();
    const conflictPolicy = asString(p, 'conflictPolicy', 'overwrite', 64).trim() || 'overwrite';
    if (!zipPath) throw new Error('zip_path_required');
    if (!new Set(['overwrite', 'skip']).has(conflictPolicy)) {
      throw new Error('invalid_payload:conflictPolicy');
    }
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
      setImmediate(() => {
        try {
          const result = importKbZip(dataRoot, {
            zipPath,
            conflictPolicy,
            onStatus: (row) => applyDetailedWorkerStatus(jobId, { type: 'status', ...row }),
            shouldCancel: () => jobs.isCancelRequested(jobId)
          }, getAppliedConfig());
          jobs.setResult(jobId, result);
          jobs.setStatus(
            jobId,
            jobs.isCancelRequested(jobId) ? 'canceled' : 'completed',
            '',
            jobs.isCancelRequested(jobId) ? { phase: 'canceled' } : completedExtras(result)
          );
        } catch (err) {
          if (isJobCanceledError(err) || jobs.isCancelRequested(jobId)) {
            jobs.setStatus(jobId, 'canceled', '', { phase: 'canceled' });
            return;
          }
          const e = normalizeError(err, 'wiki_kb_import_worker_failed');
          jobs.setStatus(jobId, 'failed', `${e.code}:${e.message}`, { phase: 'failed' });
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
        conflictPolicy,
        wikiConfig: fileModeManualVectorConfig(getAppliedConfig())
      }),
      errorCode: 'wiki_kb_import_worker_failed',
      workerErrorFallback: 'wiki_kb_import_worker_error',
      exitFallback: 'wiki_kb_import_worker_exited_without_result',
      onStatus: applyDetailedWorkerStatus,
      completedExtras,
      onResult: () => {
        const pending = Number(wikiStats(dataRoot, getAppliedConfig())?.vectorPending || 0);
        if (pending > 0) scheduleVectorSyncDrain(dataRoot, { limit: Math.max(100, pending), delayMs: 25 }, getAppliedConfig());
      },
      canceledExtras: { phase: 'canceled' },
      failedExtras: { phase: 'failed' }
    });
  });

  ipcMain.handle('job:get', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.getJob(asString(p, 'jobId', '', 128)) || null;
  });

  ipcMain.handle('job:list', async (_event, payload) => {
    const p = asObject(payload);
    return jobs.listJobs(asPositiveInt(p, 'limit', 100, 500));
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
    ipcShutdownPromise = (async () => {
      const abortReason = 'app_shutting_down';
      const readerCancels: Promise<any>[] = [];
      for (const state of activeChatRequestById.values()) {
        state?.controller?.abort?.(abortReason);
        if (state?.reader && typeof state.reader.cancel === 'function') {
          readerCancels.push(Promise.resolve(state.reader.cancel(abortReason)).catch(() => {}));
        }
      }
      for (const run of activeAgenticRuns.values()) {
        run?.controller?.abort?.(abortReason);
        if (run?.reader && typeof run.reader.cancel === 'function') {
          readerCancels.push(Promise.resolve(run.reader.cancel(abortReason)).catch(() => {}));
        }
      }
      for (const state of activeWikiMaterializeByStreamRequestId.values()) {
        state?.controller?.abort?.(abortReason);
      }

      let canceledJobs = 0;
      for (const job of jobs.listJobs(500)) {
        if (jobs.cancelJob(job.job_id)) canceledJobs += 1;
      }
      const workers = Array.from(activeWorkerByJobId.values());
      await Promise.allSettled([
        stopBackgroundVectorDrains(dataRoot, getAppliedConfig()),
        ...readerCancels,
        ...workers.map((worker) => cancelWorkerGracefully(worker))
      ]);
      activeWorkerByJobId.clear();
      return {
        ok: true,
        canceledJobs,
        canceledWorkers: workers.length,
        canceledRequests: activeChatRequestById.size + activeAgenticRuns.size + activeWikiMaterializeByStreamRequestId.size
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
    createVectorWorkerCoordinator,
    createTrustedIpcMain,
    getManagedMcpStatus,
    isTrustedRendererUrl,
    reloadManagedMcp,
    testManagedMcpServer,
    trustedRendererUrl
  }
};
