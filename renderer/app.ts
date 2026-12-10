require('./shared/prompt-editor').registerPromptEditor();
const { createKnowledgeFeature } = require('./features/knowledge');
const { createAgenticFeature, createAgenticThreadId } = require('./features/agentic');
const { createShellFeature } = require('./features/shell');
const {
  esc,
  escAttr,
  deepClone,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  isoToMs,
  safeDateLabel,
  parseStructuredText,
  compactJsonPreview,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues,
  slugifyClient
} = require('./shared/format');
const {
  compactConversationText,
  appendReadableTextChunk,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  clipConversationText
} = require('./shared/conversation-text');
const {
  LAST_ACTIVE_THREAD_STORAGE_KEY,
  LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  readStoragePreference,
  writeStoragePreference,
  saveStoredActiveThreadId,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticWorkspaceId
} = require('./shared/storage');
const {
  setInfo,
  setValue,
  setChecked,
  setNotice,
  focusElementWithoutScroll,
  afterConversationRender,
  scrollScrollableToBottom,
  scrollMaxTop,
  elementHasVerticalScroll,
  elementAllowsVerticalScroll,
  scrollDistanceFromBottom,
  shouldKeepScrollAtBottom,
  restoreScrollablePosition
} = require('./shared/dom');
const {
  normalizeRagCitationId,
  usedRagCitationIds,
  wikiPathFromCitation,
  buildRagCitationMap,
  buildMarkdownCitationMap
} = require('./shared/citations');
const {
  agenticEventErrorMessage,
  agenticEventIpcSequence,
  agenticMergeableDeltaEvent,
  agenticAlwaysRetainEvent,
  trimAgenticEventRows,
  agenticDeltaMergeKey,
  mergeAgenticRunEventList,
  mergeAgenticFinalEventList,
  agenticEventFingerprint,
  agenticTerminalErrorMergeKey,
  canonicalAgenticEventList,
  agenticTextDeltaEvent,
  agenticTextDeltaValue,
  mergeAgenticTextDeltaSnapshots,
  mergeAgenticEventListsPreservingLocal,
  agenticEventNeedsTranscriptRender: sharedAgenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript: sharedAgenticEventCanPatchLiveTranscript,
  agenticEventRequiresApproval: sharedAgenticEventRequiresApproval
} = require('./shared/agentic-events');
const {
  BYTES_PER_MB,
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT,
  CHAT_IMAGE_DEFAULT_PROMPT,
  CHAT_TEXT_DEFAULT_PROMPT,
  prepareChatImageAttachment,
  chatAttachmentMetadata,
  chatAttachmentMetadataList,
  chatAttachmentDuplicateKey,
  buildUserMessageContent,
  isChatImageFile,
  chatAttachmentFilesFromClipboard,
  buildPromptWithTextAttachments,
  prepareChatTextAttachment
} = require('./shared/attachments');

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);
const { createConversationFindState, createRendererState } = require('./state');
const { createModelService } = require('./shared/models');
const { createJobService, jobTone } = require('./shared/jobs');
const { createChatFeature } = require('./features/chat');
const { createAdminFeature } = require('./features/admin');

const state = createRendererState({
  initialAgenticThreadId: createAgenticThreadId()
});

let adminFeature = null;
let chatFeature = null;
let knowledgeFeature = null;
let agenticFeature = null;
let shellFeature = null;

const modelService = createModelService({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  onRuntimeModelsChanged() {
    chatFeature.onModelsChanged();
    agenticFeature.onModelsChanged();
  },
  onAdminModelsChanged() {
    adminFeature.onModelsChanged();
  }
});

const { refreshRuntimeModels } = modelService;

agenticFeature = createAgenticFeature({
  state,
  modelService,
  getAppApi,
  withUiBusy: (...args) => shellFeature.withUiBusy(...args),
  nextPaintFrame: (...args) => shellFeature.nextPaintFrame(...args),
  getMarkdownViewer: () => window.ChatMarkdownViewer,
  showNotice: (...args) => chatFeature.showNotice(...args),
  setView: (...args) => shellFeature.setView(...args),
  renderViews: (...args) => shellFeature.mount(...args),
  updateView: (...args) => shellFeature.render(...args),
  resizePromptElement: (...args) => shellFeature.resizePromptElement(...args),
  conversationFindState: (...args) => shellFeature.conversationFindState(...args),
  syncConversationFindHighlights: (...args) => shellFeature.syncConversationFindHighlights(...args),
  conversationFindToolbarHtml: (...args) => shellFeature.conversationFindToolbarHtml(...args),
  esc,
  escAttr,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  clipConversationText,
  afterConversationRender,
  elementHasVerticalScroll,
  restoreScrollablePosition,
  scrollMaxTop,
  scrollScrollableToBottom,
  shouldKeepScrollAtBottom,
  scrollDistanceFromBottom,
  focusElementWithoutScroll,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticWorkspaceId,
  getTheme: () => shellFeature.getTheme(),
  toggleTheme: () => shellFeature.applyTheme(shellFeature.getTheme() === 'dark' ? 'light' : 'dark'),
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  readStoragePreference,
  agenticEventErrorMessage,
  agenticEventIpcSequence,
  agenticEventRequiresApproval: sharedAgenticEventRequiresApproval,
  agenticEventNeedsTranscriptRender: sharedAgenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript: sharedAgenticEventCanPatchLiveTranscript,
  mergeAgenticRunEventList,
  mergeAgenticFinalEventList,
  mergeAgenticEventListsPreservingLocal,
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT,
  CHAT_IMAGE_DEFAULT_PROMPT,
  CHAT_TEXT_DEFAULT_PROMPT,
  prepareChatImageAttachment,
  chatAttachmentMetadata,
  chatAttachmentMetadataList,
  chatAttachmentDuplicateKey,
  buildUserMessageContent,
  isChatImageFile,
  buildPromptWithTextAttachments,
  prepareChatTextAttachment,
  chatAttachmentFilesFromClipboard
});

const jobService = createJobService({
  state,
  getAppApi,
  terminalStatuses: TERMINAL_JOB_STATUSES,
  onJobsChanged({ activeJob }) {
    return adminFeature.onJobsChanged({ activeJob });
  },
  onCancelError(err) {
    adminFeature.onJobCancelError(err);
  }
});

const { refreshJobs, activeJobCount } = jobService;

knowledgeFeature = createKnowledgeFeature({
  state,
  esc,
  escAttr,
  formatNumber,
  safeDateLabel,
  buildMarkdownCitationMap,
  parseTags,
  parseDelimitedValues,
  serializeDelimitedValues,
  setNotice,
  slugifyClient,
  restoreScrollablePosition,
  terminalJobStatuses: TERMINAL_JOB_STATUSES,
  jobTone,
  getAppApi,
  withUiBusy: (...args) => shellFeature.withUiBusy(...args),
  jobService,
  setInfo,
  setView: (...args) => shellFeature.setView(...args),
  openChatDraft: (...args) => chatFeature.openDraft(...args),
  renderSidebarSummary: (...args) => shellFeature.renderSidebarSummary(...args),
  renderWorkspaceSidebar: (...args) => chatFeature.renderSidebar(...args),
  renderWorkspaceConversation: (...args) => chatFeature.renderConversation(...args),
  renderVectorStatus: (...args) => adminFeature.renderVectorStatus(...args),
  refreshAdminStatus: (...args) => adminFeature.refreshStatus(...args)
});

chatFeature = createChatFeature({
  state,
  getAppApi,
  modelService,
  jobService,
  shellPorts: {
    resizePromptElement: (...args) => shellFeature.resizePromptElement(...args),
    nextPaintFrame: (...args) => shellFeature.nextPaintFrame(...args),
    conversationFindToolbarHtml: (...args) => shellFeature.conversationFindToolbarHtml(...args),
    setView: (...args) => shellFeature.setView(...args)
  },
  conversationFind: {
    conversationFindState: (...args) => shellFeature.conversationFindState(...args),
    syncConversationFindHighlights: (...args) => shellFeature.syncConversationFindHighlights(...args)
  },
  knowledgePorts: {
    wikiStatCount: (...args) => knowledgeFeature.statCount(...args),
    wikiDocSourceLinks: (...args) => knowledgeFeature.docSourceLinks(...args),
    slugifyClient,
    wikiTypeFromPath: (...args) => knowledgeFeature.typeFromPath(...args),
    getWikiDoc: (...args) => knowledgeFeature.getDocument(...args),
    createWikiDoc: (...args) => knowledgeFeature.createDocument(...args),
    onWikiDraftSaved: (...args) => knowledgeFeature.onDraftSaved(...args),
    openKnowledgeDoc: (...args) => knowledgeFeature.openDocument(...args)
  },
  adminPorts: {
    selectHistoryReviewThread: (...args) => adminFeature.selectHistoryReviewThread(...args),
    renderOpsSummary: (...args) => adminFeature.renderOpsSummary(...args),
    onHistoryChanged: (...args) => adminFeature.onHistoryChanged(...args)
  },
  agenticPorts: {
    eventLabel: agenticFeature.eventLabel
  }
});

adminFeature = createAdminFeature({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  modelService,
  jobService,
  jobTone,
  renderSidebarSummary: (...args) => shellFeature.renderSidebarSummary(...args),
  threadDisplayTitle: chatFeature.threadDisplayTitle,
  applyInitialChatDefaults: chatFeature.applyInitialDefaults,
  syncChatControls: chatFeature.syncControls,
  renderKnowledgeSummary: (...args) => knowledgeFeature.renderSummary(...args),
  renderWorkspaceSidebar: chatFeature.renderSidebar,
  renderWorkspaceConversation: chatFeature.renderConversation,
  renderStatusSummary: chatFeature.renderStatus,
  setInfo,
  synchronizeKnowledgeJobs: (...args) => knowledgeFeature.synchronizeJobs(...args),
  refreshHistory: chatFeature.refreshHistory
});

shellFeature = createShellFeature({
  state,
  createConversationFindState,
  esc,
  escAttr,
  formatNumber,
  focusElementWithoutScroll,
  afterConversationRender,
  getMarkdownViewer: () => window.ChatMarkdownViewer,
  revealAgenticFindMatches: (...args) => agenticFeature.revealFindMatches(...args),
  getKnowledgeStatCount: (...args) => knowledgeFeature.statCount(...args),
  activeJobCount,
  confirmKnowledgeNavigation: (...args) => knowledgeFeature.confirmNavigation(...args),
  showAdminNotice: (...args) => adminFeature.showNotice(...args),
  showChatNotice: (...args) => chatFeature.showNotice(...args),
  mountChat: (...args) => chatFeature.mount(...args),
  mountAgentic: (...args) => agenticFeature.mount(...args),
  onAgenticOpen() {
    if (state.modelOptionsLoading || typeof getAppApi()?.listProviderModels !== 'function') return;
    void refreshRuntimeModels().catch((err) => console.warn('[PrivateArchive renderer] 모델 목록 갱신 실패', err));
  },
  mountKnowledge: (...args) => knowledgeFeature.mount(...args),
  mountAdmin: (...args) => adminFeature.mount(...args),
  renderChatSidebar: (...args) => chatFeature.renderSidebar(...args),
  renderChatWorkspaceMode: (...args) => chatFeature.render(...args),
  renderAgentic: (...args) => agenticFeature.render(...args),
  renderKnowledge: (...args) => knowledgeFeature.render(...args),
  renderAdmin: (...args) => adminFeature.render(...args),
  renderChatConversation: (...args) => chatFeature.renderConversation(...args),
  resizeChatPrompt: (...args) => chatFeature.resizePrompt(...args),
  resizeAgenticPrompt: (...args) => agenticFeature.resizePrompt(...args),
  handleChatCitationClick: (...args) => chatFeature.handleCitationClick(...args)
});

let jobsPollTimer = null;

function getAppApi() {
  return window.appApi && typeof window.appApi === 'object' ? window.appApi : null;
}

function currentConfig() {
  return deepClone(state.configSnapshot?.saved || state.configSnapshot?.applied || {});
}

async function bootstrap() {
  shellFeature.mount();
  shellFeature.render();
  shellFeature.bindNavigationEvents();
  agenticFeature.bindToggleEvent();
  shellFeature.bindQuickViewEvents();
  agenticFeature.bindEvents();
  chatFeature.bindEvents();
  shellFeature.bindGlobalEvents();
  knowledgeFeature.bindEvents();
  adminFeature.bindEvents();
  agenticFeature.installSmokeHook();
  chatFeature.syncControls();
  adminFeature.syncConfigForm();

  const appApi = getAppApi();
  if (!appApi) {
    shellFeature.showBootstrapWarning(
      'Electron preload bridge is unavailable. 앱을 PrivateArchive.exe로 실행했는지, 또는 보안 프로그램이 preload script를 차단했는지 확인하세요.',
      'danger'
    );
    return;
  }

  if (typeof appApi.onChatStream === 'function') {
    appApi.onChatStream(chatFeature.handleStream);
  }
  if (typeof appApi.onAgenticRunEvent === 'function') {
    appApi.onAgenticRunEvent(agenticFeature.handleRunEvent);
  }
  if (typeof appApi.onWikiMaterializeStream === 'function') {
    appApi.onWikiMaterializeStream(knowledgeFeature.handleMaterializeStream);
  }
  if (typeof appApi.onShutdownProgress === 'function') {
    appApi.onShutdownProgress(shellFeature.renderShutdownProgress);
  }
  if (typeof appApi.onNavigateBack === 'function') {
    appApi.onNavigateBack(() => window.dispatchEvent(new Event('app:navigate-back')));
  }

  await chatFeature.loadPromptResources();

  try {
    state.configSnapshot = await appApi.getRuntimeConfig();
    chatFeature.applyInitialDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
    chatFeature.syncControls();
    adminFeature.syncConfigForm();
  } catch (err) {
    shellFeature.showBootstrapWarning(`초기 설정을 불러오지 못했습니다: ${err.message}`, 'warning');
  }

  const settled = await Promise.allSettled([
    adminFeature.refreshConfig(),
    adminFeature.refreshStatus(),
    chatFeature.refreshHistory({ forceScrollToBottom: true }),
    knowledgeFeature.refreshStats(),
    refreshJobs(),
    adminFeature.refreshTokenMeta(),
    refreshRuntimeModels(),
    adminFeature.refreshModelCatalog(),
    adminFeature.refreshSkills(),
    adminFeature.refreshAgenticTools(),
    adminFeature.refreshAgenticMcp(),
    agenticFeature.restoreWorkspaceSelection()
  ]);
  const failed = settled
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.status === 'rejected');
  if (failed.length) {
    const first = failed[0].entry as any;
    const message = first.reason?.message || String(first.reason || 'renderer_initialization_failed');
    shellFeature.showBootstrapWarning(`일부 초기 화면 데이터를 불러오지 못했습니다: ${message}`, 'warning');
  }

  if (jobsPollTimer) clearInterval(jobsPollTimer);
  jobsPollTimer = setInterval(() => {
    refreshJobs().catch(() => {});
  }, 2500);
}

bootstrap().catch((err) => {
  adminFeature.showNotice(`초기화 실패: ${err.message}`, 'danger');
  chatFeature.showNotice(`초기화 실패: ${err.message}`, 'danger');
});
