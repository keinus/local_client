const { createKnowledgeFeature } = require('./features/knowledge');
const { createAgenticTranscript } = require('./features/agentic/transcript');
const { createAgenticTranscriptView } = require('./features/agentic/transcript-view');
const { createAgenticGit } = require('./features/agentic/git');
const { createAgenticWorkspace, createAgenticThreadId } = require('./features/agentic/workspace');
const { createAgenticView } = require('./features/agentic/view');
const { createAgenticRunController } = require('./features/agentic/run-controller');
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
  serializeDelimitedValues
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
  LAST_AGENTIC_THREAD_STORAGE_KEY,
  AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY,
  LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY,
  LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
  readStoragePreference,
  writeStoragePreference,
  saveStoredActiveThreadId,
  saveStoredAgenticThreadId,
  saveStoredAgenticWorkspaceId,
  loadStoredAgenticThreadId,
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

const VIEW_META = {
  workspace: { title: 'Chat', desc: '대화, 세션 설정, 시스템 상태를 함께 보는 기본 작업 화면입니다.' },
  agentic: { title: 'Agentic', desc: 'workspace 폴더를 지정해 Private Agent 방식 작업을 실행합니다.' },
  knowledge: { title: 'Knowledge', desc: 'LLM Wiki 조회, 원본, 검토를 관리합니다.' },
  admin: { title: 'Admin', desc: '런타임 연결과 기본 정책을 관리합니다.' }
};

const MENU = [
  { key: 'workspace', label: 'Chat', detail: '대화와 세션' },
  { key: 'agentic', label: 'Agentic', detail: 'workspace 기반 자동 작업' },
  { key: 'knowledge', label: 'Knowledge', detail: 'LLM Wiki 관리' },
  { key: 'admin', label: 'Admin', detail: '런타임 설정' }
];
const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);

const { createConversationFindState, createRendererState } = require('./state');

const state = createRendererState({
  initialAgenticThreadId: loadStoredAgenticThreadId() || createAgenticThreadId()
});

let knowledgeFeature = null;


const { createModelService } = require('./shared/models');
const { createJobService } = require('./shared/jobs');
const { createChatFeature } = require('./features/chat');
const { createAdminFeature } = require('./features/admin');

let adminFeature = null;
let chatFeature = null;
let agenticView = null;

const modelService = createModelService({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  onRuntimeModelsChanged() {
    chatFeature.onModelsChanged();
    agenticView.onModelsChanged();
  },
  onAdminModelsChanged() {
    adminFeature.onModelsChanged();
  }
});

const {
  fallbackModelId,
  availableModelRecords,
  findModelRecord,
  agenticCapableModelRecords,
  defaultAgenticModelId,
  refreshRuntimeModels
} = modelService;

const agenticTranscript = createAgenticTranscript({
  state,
  activeAgenticRun: (...args) => activeAgenticRun(...args),
  esc,
  escAttr,
  formatBytesCompact,
  formatNumber,
  appendAgenticReasoningChunk,
  clipConversationText,
  agenticEventErrorMessage,
  agenticEventRequiresApproval: sharedAgenticEventRequiresApproval,
  agenticEventNeedsTranscriptRender: sharedAgenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript: sharedAgenticEventCanPatchLiveTranscript,
  mergeAgenticEventListsPreservingLocal
});

const {
  canonicalAgenticCommandName,
  agenticCommandToken,
  agenticCommandFromPrompt,
  normalizeAgenticCommandForDisplay,
  agenticCommandFromRun,
  agenticRunDisplayPrompt,
  renderAgenticCommandBadge,
  agenticRunTitle,
  agenticRunTimeLabel,
  agenticRunIdValue,
  agenticRunThreadId,
  agenticRunWorkspaceId,
  agenticRunEventList,
  mergeAgenticRunPreservingLocal,
  agenticRunTranscriptSegments,
  agenticLatestReasoningSegment,
  agenticEventLabel,
  agenticEventSummary,
  agenticEventOutputText,
  agenticEventRequiresApproval,
  agenticEventNeedsTranscriptRender,
  agenticEventCanPatchLiveTranscript,
  agenticErrorStatus,
  agenticStreamErrorEvent,
  agenticErrorGroups,
  agenticSegmentKind,
  agenticIsStepActivitySegment,
  agenticErrorGroupKey,
  agenticSegmentTitle,
  agenticSegmentSummary,
  agenticSegmentDataText,
  agenticInlineSummary,
  agenticModelStepSummary,
  agenticStepActivitySummary,
  agenticStepActivityTone,
  agenticTodosFromOutput,
  agenticTodoEvidenceText,
  agenticTodoStatusTone,
  agenticTodoStatusLabel,
  agenticToolInputSummary,
  agenticToolResultSummary,
  latestAgenticTodoOutput,
  agenticCurrentActivity,
  agenticRunAnswerText,
  agenticRunThinkingText,
  isAgenticRunLive,
  agenticInputBlocked,
  shouldRenderAgenticManualMessages,
  agenticConversationRuns,
  agenticRunMessages,
  agenticConversationMessages
} = agenticTranscript;

const agenticTranscriptView = createAgenticTranscriptView({
  state,
  transcript: agenticTranscript,
  activeAgenticRun: (...args) => activeAgenticRun(...args),
  esc,
  escAttr,
  formatTime,
  afterConversationRender,
  elementHasVerticalScroll,
  restoreScrollablePosition,
  scrollMaxTop,
  scrollScrollableToBottom,
  shouldKeepScrollAtBottom,
  appendAgenticReasoningChunk,
  normalizeAgenticAssistantDisplayText,
  conversationFindState: (...args) => conversationFindState(...args),
  syncConversationFindHighlights: (...args) => syncConversationFindHighlights(...args),
  getMarkdownViewer: () => window.ChatMarkdownViewer,
  renderOutputApprovalPanel: (...args) => renderAgenticOutputApprovalPanel(...args),
  renderTodoPanelMount: (...args) => renderAgenticTodoPanelMount(...args),
  renderTodoRows: (...args) => renderAgenticTodoPanelMount(...args)
});

const {
  scheduleMessagesRender: scheduleAgenticMessagesRender,
  flushMessagesRender: flushAgenticMessagesRender,
  renderRunMessagesFromState: renderAgenticRunMessagesFromState,
  renderMessages: renderAgenticMessages,
  unmountMessages: unmountAgenticMessages,
  detachMessagesForViewRender: detachAgenticMessagesForViewRender,
  appendLiveOutput: appendAgenticLiveOutput,
  appendLiveThinking: appendAgenticLiveThinking,
  resetOutputScrollState: resetAgenticOutputScrollState,
  outputScrollElement: agenticOutputScrollElement,
  revealFindMatches: revealAgenticLazyFindMatches,
  handleLazyDetailsToggle: handleAgenticLazyDetailsToggle,
  bindOutputScroll: bindAgenticOutputScroll,
  snapshotRenderCounters: snapshotAgenticRenderCounters
} = agenticTranscriptView;

const agenticGit = createAgenticGit({
  state,
  esc,
  escAttr,
  formatNumber,
  getAppApi,
  render: (...args) => renderAgenticView(...args),
  addWorkspaceOpenEvent: (...args) => addAgenticWorkspaceOpenEvent(...args)
});

const {
  renderAgenticGitPanel,
  renderAgenticGitModal,
  refreshAgenticGit,
  runSelectedAgenticGitAction,
  initSelectedAgenticGitRepository
} = agenticGit;

const agenticWorkspace = createAgenticWorkspace({
  state,
  transcript: agenticTranscript,
  modelService,
  storage: {
    loadStoredAgenticWorkspaceId,
    saveStoredAgenticThreadId,
    saveStoredAgenticWorkspaceId
  },
  getAppApi,
  resetOutputScrollState: (...args) => resetAgenticOutputScrollState(...args),
  refreshApprovals: (...args) => refreshAgenticApprovals(...args),
  refreshGit: (...args) => refreshAgenticGit(...args),
  render: (...args) => renderAgenticView(...args),
  addWorkspaceOpenEvent: (...args) => addAgenticWorkspaceOpenEvent(...args)
});

const {
  agenticThreadModel,
  agenticModelLocked,
  resolveAgenticModelSelection,
  agenticRunMatchesCurrentThread,
  selectedAgenticRun,
  activeAgenticRun,
  explicitlySelectedAgenticRun,
  latestCurrentThreadAgenticRun,
  agenticTodoPanelRun,
  applyAgenticWorkspaceSelection,
  refreshAgenticRuns,
  startNewAgenticConversation,
  selectAgenticWorkspace,
  openSelectedAgenticWorkspace,
  restoreAgenticWorkspaceSelection
} = agenticWorkspace;

agenticView = createAgenticView({
  state,
  transcript: agenticTranscript,
  transcriptView: agenticTranscriptView,
  git: agenticGit,
  workspace: agenticWorkspace,
  modelService,
  esc,
  escAttr,
  formatBytesCompact,
  formatCharsCompact,
  formatNumber,
  focusElementWithoutScroll,
  resizePromptElement,
  conversationFindToolbarHtml,
  CHAT_ATTACHMENT_ACCEPT,
  CHAT_ATTACHMENT_MAX_COUNT
});

const {
  mount: mountAgenticView,
  render: renderAgenticView,
  resizePrompt: resizeAgenticPrompt,
  renderAttachmentPreview: renderAgenticAttachmentPreview,
  renderOutputApprovalPanel: renderAgenticOutputApprovalPanel,
  renderTodoPanelMount: renderAgenticTodoPanelMount
} = agenticView;

const agenticRunController = createAgenticRunController({
  state,
  transcript: agenticTranscript,
  transcriptView: agenticTranscriptView,
  workspace: agenticWorkspace,
  git: agenticGit,
  view: agenticView,
  modelService,
  attachments: {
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
    prepareChatTextAttachment
  },
  events: {
    agenticEventErrorMessage,
    mergeAgenticRunEventList,
    mergeAgenticFinalEventList
  },
  storage: { saveStoredAgenticThreadId },
  getAppApi,
  withUiBusy,
  nextPaintFrame,
  appendAgenticReasoningChunk,
  showNotice: (...args) => showChatNotice(...args),
  createThreadId: createAgenticThreadId
});

const {
  hasDuplicateAttachment: hasDuplicateAgenticAttachment,
  addAttachmentFiles: addAgenticAttachmentFiles,
  removeAttachment: removeAgenticAttachment,
  applyCommandDraft: applyAgenticCommandDraft,
  updateRun: updateAgenticRun,
  appendRunOutput: appendAgenticRunOutput,
  appendRunThinking: appendAgenticRunThinking,
  appendRunEvent: appendAgenticRunEvent,
  appendFinalReplayChunk: appendAgenticFinalReplayChunk,
  takeFinalReplayText: takeAgenticFinalReplayText,
  clearFinalReplay: clearAgenticFinalReplay,
  refreshApprovals: refreshAgenticApprovals,
  decideApproval: decideAgenticApproval,
  handleApprovalClick: handleAgenticApprovalClick,
  startRun: startAgenticRun,
  cancelRun: cancelAgenticRun,
  handleStream: handleAgenticStream
} = agenticRunController;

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

const {
  refreshJobs,
  cancelSelectedJob,
  activeJobCount,
  latestVectorRebuildJob,
  latestVectorDrainJob,
  activeVectorRebuildJob,
  activeVectorDrainJob
} = jobService;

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
  withUiBusy,
  jobService,
  setInfo,
  setView,
  renderSidebarSummary,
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
    resizePromptElement,
    nextPaintFrame,
    conversationFindToolbarHtml
  },
  conversationFind: {
    conversationFindState,
    syncConversationFindHighlights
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
    handleStream: handleAgenticStream,
    eventLabel: agenticEventLabel
  }
});

const {
  mount: mountChatView,
  render: renderWorkspaceModeUi,
  showNotice: showChatNotice,
  resizePrompt: resizeWorkspacePrompt,
  renderStatus: renderStatusSummary,
  renderSidebar: renderWorkspaceSidebar,
  renderConversation: renderWorkspaceConversation,
  syncControls: syncChatControls,
  threadDisplayTitle,
  handleCitationClick: handleChatCitationClick,
  applyInitialDefaults: applyInitialChatDefaults,
  refreshHistory,
  handleStream: handleChatStream,
  loadPromptResources
} = chatFeature;

adminFeature = createAdminFeature({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  modelService,
  jobService,
  jobTone,
  renderSidebarSummary,
  threadDisplayTitle,
  applyInitialChatDefaults,
  syncChatControls,
  renderKnowledgeSummary: (...args) => knowledgeFeature.renderSummary(...args),
  renderWorkspaceSidebar,
  renderWorkspaceConversation,
  renderStatusSummary,
  setInfo,
  synchronizeKnowledgeJobs: (...args) => knowledgeFeature.synchronizeJobs(...args),
  refreshHistory
});
let jobsPollTimer = null;



function compactMetricHtml(title, value, note, tone = '') {
  return `
    <article class="compact-metric ${tone}">
      <span class="compact-metric-label">${esc(title)}</span>
      <strong class="compact-metric-value">${esc(value)}</strong>
      <span class="compact-metric-note">${esc(note)}</span>
    </article>
  `;
}



function getAppApi() {
  return window.appApi && typeof window.appApi === 'object' ? window.appApi : null;
}

function showRendererBootstrapWarning(message, tone = 'warning') {
  const text = String(message || '').trim();
  if (!text) return;
  console.warn(`[PersonalArchive renderer] ${text}`);
  adminFeature.showNotice(text, tone);
  showChatNotice(text, tone);
}

function syncUiBusyState() {
  const busy = Number(state.uiBusyCount || 0) > 0;
  document.documentElement.classList.toggle('app-busy', busy);
  document.body.classList.toggle('app-busy', busy);
  if (busy) {
    document.body.setAttribute('aria-busy', 'true');
  } else {
    document.body.removeAttribute('aria-busy');
  }
  const knowledgeView = document.getElementById('view-knowledge');
  if (knowledgeView) knowledgeView.inert = busy;
}

function beginUiBusy() {
  state.uiBusyCount = Math.max(0, Number(state.uiBusyCount || 0)) + 1;
  syncUiBusyState();
  return () => {
    state.uiBusyCount = Math.max(0, Number(state.uiBusyCount || 0) - 1);
    syncUiBusyState();
  };
}

async function withUiBusy(fn) {
  const release = beginUiBusy();
  await nextPaintFrame();
  try {
    return await fn();
  } finally {
    release();
  }
}

const PROMPT_AUTOSIZE_CHAR_LIMIT = 32 * 1024;

function resizePromptElement(promptEl, requestedMaxHeight = null) {
  if (!promptEl) return;

  const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.42);
  const defaultMaxHeight = Math.max(180, Math.min(400, viewportLimit || 400));
  const requested = Number(requestedMaxHeight);
  const maxHeight = Number.isFinite(requested) && requested > 0 ? requested : defaultMaxHeight;
  promptEl.style.setProperty('--workspace-prompt-max-height', `${maxHeight}px`);
  if (String(promptEl.value || '').length >= PROMPT_AUTOSIZE_CHAR_LIMIT) {
    promptEl.style.height = `${maxHeight}px`;
    promptEl.style.overflowY = 'auto';
    return;
  }

  promptEl.style.height = 'auto';
  const scrollHeight = Number(promptEl.scrollHeight || 0);
  const nextHeight = Math.max(88, Math.min(scrollHeight, maxHeight));
  promptEl.style.height = `${nextHeight}px`;
  promptEl.style.overflowY = scrollHeight > maxHeight ? 'auto' : 'hidden';
}


function normalizeConversationFindSurface(surface) {
  const value = String(surface || '').trim();
  return value === 'agentic' ? 'agentic' : value === 'workspace' ? 'workspace' : '';
}

function visibleConversationFindSurface() {
  return state.view === 'agentic' ? 'agentic' : state.view === 'workspace' ? 'workspace' : '';
}

function conversationFindState(surface) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return createConversationFindState();
  state.conversationFind = state.conversationFind || {};
  if (!state.conversationFind[key]) state.conversationFind[key] = createConversationFindState();
  return state.conversationFind[key];
}

function conversationFindContainer(surface) {
  const key = normalizeConversationFindSurface(surface);
  return document.getElementById(key === 'agentic' ? 'agenticMessages' : 'chatMessages');
}

function conversationFindCountLabel(find) {
  const count = Math.max(0, Number(find?.matchCount || 0));
  if (!String(find?.query || '').trim()) return '0/0';
  if (!count) return '0/0';
  const active = Math.max(0, Math.min(count - 1, Number(find?.activeIndex || 0)));
  return `${formatNumber(active + 1)}/${formatNumber(count)}`;
}

function conversationFindToolbarHtml(surface) {
  const key = normalizeConversationFindSurface(surface);
  const find = conversationFindState(key);
  const open = Boolean(find.open);
  const disabled = !String(find.query || '').trim() || Number(find.matchCount || 0) <= 0;
  return `
    <div class="conversation-find-shell" data-conversation-find-shell="${escAttr(key)}">
      <button type="button" class="secondary slim-btn conversation-find-open ${open ? 'hidden' : ''}" data-conversation-find-open="${escAttr(key)}" ${open ? 'hidden' : ''}>찾기</button>
      <div class="conversation-find-bar ${open ? '' : 'hidden'}" data-conversation-find-bar="${escAttr(key)}" ${open ? '' : 'hidden'}>
        <label class="conversation-find-field">
          <span>현재 대화에서 찾기</span>
          <input data-conversation-find-input="${escAttr(key)}" type="search" value="${escAttr(find.query || '')}" placeholder="검색어" autocomplete="off" />
        </label>
        <span class="conversation-find-count" data-conversation-find-count="${escAttr(key)}">${esc(conversationFindCountLabel(find))}</span>
        <button type="button" class="secondary icon-btn conversation-find-nav" data-conversation-find-prev="${escAttr(key)}" title="이전 결과" aria-label="이전 결과" ${disabled ? 'disabled' : ''}>↑</button>
        <button type="button" class="secondary icon-btn conversation-find-nav" data-conversation-find-next="${escAttr(key)}" title="다음 결과" aria-label="다음 결과" ${disabled ? 'disabled' : ''}>↓</button>
        <button type="button" class="secondary icon-btn conversation-find-close" data-conversation-find-close="${escAttr(key)}" title="닫기" aria-label="닫기">×</button>
      </div>
    </div>
  `;
}

function renderConversationFindControls(surface) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  const find = conversationFindState(key);
  const shell = document.querySelector(`[data-conversation-find-shell="${key}"]`);
  const openButton = shell?.querySelector(`[data-conversation-find-open="${key}"]`);
  const bar = shell?.querySelector(`[data-conversation-find-bar="${key}"]`);
  const input = shell?.querySelector(`[data-conversation-find-input="${key}"]`);
  const count = shell?.querySelector(`[data-conversation-find-count="${key}"]`);
  const prev = shell?.querySelector(`[data-conversation-find-prev="${key}"]`);
  const next = shell?.querySelector(`[data-conversation-find-next="${key}"]`);
  const open = Boolean(find.open);
  const disabled = !String(find.query || '').trim() || Number(find.matchCount || 0) <= 0;
  if (openButton) {
    openButton.hidden = open;
    openButton.classList.toggle('hidden', open);
  }
  if (bar) {
    bar.hidden = !open;
    bar.classList.toggle('hidden', !open);
  }
  if (input && input.value !== String(find.query || '')) {
    input.value = String(find.query || '');
  }
  if (count) count.textContent = conversationFindCountLabel(find);
  if (prev) prev.disabled = disabled;
  if (next) next.disabled = disabled;
}

function syncConversationFindHighlights(surface, options: any = {}) {
  const key = normalizeConversationFindSurface(surface);
  if (!key || visibleConversationFindSurface() !== key) return;
  const find = conversationFindState(key);
  const container = conversationFindContainer(key);
  const api = window.ChatMarkdownViewer;
  const query = String(find.query || '').trim();
  if (!container || !api?.applyFindHighlights || !find.open || !query) {
    if (container && api?.clearFindHighlights) api.clearFindHighlights(container, { namespace: key });
    find.matchCount = 0;
    find.activeIndex = 0;
    renderConversationFindControls(key);
    return;
  }
  if (key === 'agentic') revealAgenticLazyFindMatches(container, query);
  const result = api.applyFindHighlights(container, {
    namespace: key,
    query,
    activeIndex: find.activeIndex,
    scroll: options.scroll === true
  });
  find.matchCount = Math.max(0, Number(result?.matchCount || 0));
  find.activeIndex = Number(result?.activeIndex) >= 0 ? Number(result.activeIndex) : 0;
  renderConversationFindControls(key);
}

function syncVisibleConversationFindHighlights(options: any = {}) {
  const surface = visibleConversationFindSurface();
  if (surface) syncConversationFindHighlights(surface, options);
}

function focusConversationFindInput(surface) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  afterConversationRender(() => {
    const input = document.querySelector(`[data-conversation-find-input="${key}"]`);
    if (!input) return;
    input.focus();
    if (typeof input.select === 'function') input.select();
  }, 1);
}

function openConversationFind(surface) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  const find = conversationFindState(key);
  if (!find.open) find.returnFocusId = document.activeElement?.id || '';
  find.open = true;
  renderConversationFindControls(key);
  syncConversationFindHighlights(key, { scroll: Boolean(String(find.query || '').trim()) });
  focusConversationFindInput(key);
}

function closeConversationFind(surface) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  const find = conversationFindState(key);
  const returnFocusId = String(find.returnFocusId || '');
  find.returnFocusId = '';
  find.open = false;
  renderConversationFindControls(key);
  const container = conversationFindContainer(key);
  if (container && window.ChatMarkdownViewer?.clearFindHighlights) {
    window.ChatMarkdownViewer.clearFindHighlights(container, { namespace: key });
  }
  afterConversationRender(() => {
    const fallbackSelector = `[data-conversation-find-open="${key}"]`;
    const target = returnFocusId
      ? document.getElementById(returnFocusId)
      : document.querySelector(fallbackSelector);
    const fallbackPrompt = document.getElementById(key === 'agentic' ? 'agenticTaskPrompt' : 'chatPrompt');
    if (!focusElementWithoutScroll(target)) focusElementWithoutScroll(fallbackPrompt);
  }, 1);
}

function updateConversationFindQuery(surface, query) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  const find = conversationFindState(key);
  find.open = true;
  find.query = String(query || '');
  find.activeIndex = 0;
  renderConversationFindControls(key);
  syncConversationFindHighlights(key, { scroll: Boolean(find.query.trim()) });
}

function moveConversationFind(surface, delta) {
  const key = normalizeConversationFindSurface(surface);
  if (!key) return;
  const find = conversationFindState(key);
  if (!String(find.query || '').trim()) return;
  const count = Math.max(0, Number(find.matchCount || 0));
  if (!count) {
    syncConversationFindHighlights(key, { scroll: false });
    if (!Number(find.matchCount || 0)) return;
  }
  const nextCount = Math.max(1, Number(find.matchCount || 0));
  find.activeIndex = ((Number(find.activeIndex || 0) + Number(delta || 0)) % nextCount + nextCount) % nextCount;
  renderConversationFindControls(key);
  syncConversationFindHighlights(key, { scroll: true });
}

function handleConversationFindKeydown(event) {
  const target = event.target;
  const surface = visibleConversationFindSurface();
  if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key || '').toLowerCase() === 'f' && surface) {
    event.preventDefault();
    openConversationFind(surface);
    return;
  }
  const input = target?.closest?.('[data-conversation-find-input]');
  if (input) {
    const key = normalizeConversationFindSurface(input.dataset.conversationFindInput);
    if (event.key === 'Enter') {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      moveConversationFind(key, event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeConversationFind(key);
      return;
    }
  }
  if (event.key === 'Escape' && surface && conversationFindState(surface).open) {
    closeConversationFind(surface);
  }
}

function nextPaintFrame() {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(finish);
    }
    window.setTimeout(finish, 50);
  });
}

function currentConfig() {
  return deepClone(state.configSnapshot?.saved || state.configSnapshot?.applied || {});
}








function setPrimaryNavigationOpen(open) {
  const expanded = Boolean(open);
  document.body.classList.toggle('nav-open', expanded);
  document.getElementById('openNavBtn')?.setAttribute('aria-expanded', String(expanded));
}

function setView(view) {
  const nextView = view === 'operations' ? 'admin' : view;
  if (state.view === 'knowledge' && nextView !== 'knowledge' && !knowledgeFeature.confirmNavigation('', { force: true })) {
    return;
  }
  state.view = Object.prototype.hasOwnProperty.call(VIEW_META, nextView) ? nextView : 'workspace';
  setPrimaryNavigationOpen(false);
  updateView();
}


function renderSidebarSummary() {
  const el = document.getElementById('sidebarSummary');
  if (!el) return;

  const upstreamReady = Boolean(state.status?.upstream?.appliedBaseUrl);
  const tokenReady = Boolean(state.status?.upstream?.appliedTokenConfigured || state.status?.upstream?.storedTokenExists);
  const rawCount = knowledgeFeature.statCount('byLayer', 'raw');
  const wikiCount = knowledgeFeature.statCount('byLayer', 'wiki');
  const activeJobs = activeJobCount();

  el.innerHTML = [
    compactMetricHtml('Upstream', upstreamReady ? 'Ready' : 'Setup', tokenReady ? '토큰 상태 확인됨' : '토큰 필요', upstreamReady ? 'good' : 'warning'),
    compactMetricHtml('Wiki', `${formatNumber(wikiCount)}`, `${formatNumber(rawCount)} raw sources`, wikiCount ? 'good' : ''),
    compactMetricHtml('Jobs', formatNumber(activeJobs), activeJobs > 0 ? '백그라운드 작업 진행 중' : '현재 대기 중', activeJobs > 0 ? 'warning' : '')
  ].join('');
}

function navIconHtml(key) {
  const paths = {
    workspace: `
      <path d="M7.5 18.5 3.75 21v-5.25A8.25 8.25 0 1 1 7.5 18.5Z" />
      <path d="M8 9.25h8M8 13h5.5" />
    `,
    agentic: `
      <rect x="4" y="5" width="16" height="14" rx="4" />
      <path d="M9 12h.01M15 12h.01M9 16h6M12 5V2.5M9.5 2.5h5" />
    `,
    knowledge: `
      <path d="M3.75 5.5A3.5 3.5 0 0 1 7.25 2H11v17.5H7.25a3.5 3.5 0 0 0-3.5 3V5.5Z" />
      <path d="M20.25 5.5A3.5 3.5 0 0 0 16.75 2H13v17.5h3.75a3.5 3.5 0 0 1 3.5 3V5.5Z" />
    `,
    admin: `
      <path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6" />
      <circle cx="14" cy="7" r="2" /><circle cx="6" cy="17" r="2" />
    `
  };
  const body = paths[key] || paths.workspace;
  return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

function renderMenu() {
  const container = document.getElementById('menu');
  if (!container) return;
  container.innerHTML = MENU.map((item) => {
    const active = state.view === item.key ? 'active' : '';
    return `
      <button type="button" class="menu-item ${active}" data-view="${item.key}" ${active ? 'aria-current="page"' : ''}>
        <span class="menu-item-icon">${navIconHtml(item.key)}</span>
        <span class="menu-item-copy">
          <span class="menu-item-label">${esc(item.label)}</span>
          <span class="menu-item-detail">${esc(item.detail)}</span>
        </span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.menu-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      setView(btn.dataset.view);
    });
  });
}














































































function renderViews() {
  mountChatView();
  mountAgenticView();

  knowledgeFeature.mount();

  adminFeature.mount();
}

function updateView() {
  Object.keys(VIEW_META).forEach((key) => {
    const el = document.getElementById(`view-${key}`);
    if (!el) return;
    el.classList.toggle('hidden', key !== state.view);
  });

  renderMenu();
  renderWorkspaceSidebar();
  renderWorkspaceModeUi();
  renderAgenticView();
  knowledgeFeature.render();
  adminFeature.render();
  renderWorkspaceConversation();
  afterConversationRender(() => syncVisibleConversationFindHighlights({ scroll: false }), 2);
}






















function slugifyClient(text, fallback = 'source') {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}


function jobTone(status) {
  const value = String(status || 'queued');
  if (value === 'failed') return 'danger';
  if (value === 'completed') return 'good';
  if (value === 'canceled') return 'muted';
  return 'warning';
}












function addAgenticWorkspaceOpenEvent(type, message) {
  state.agenticRunEvents = [
    ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
    { type, message }
  ].slice(-120);
  renderAgenticView();
}
























function bindEvents() {
  document.getElementById('openNavBtn').addEventListener('click', () => {
    setPrimaryNavigationOpen(true);
  });
  document.getElementById('closeNavBtn').addEventListener('click', () => {
    setPrimaryNavigationOpen(false);
    document.getElementById('openNavBtn')?.focus();
  });
  document.getElementById('navScrim').addEventListener('click', (event) => {
    const clientX = Number(event.clientX || 0);
    const clientY = Number(event.clientY || 0);
    const pointerDismiss = Number(event.detail || 0) > 0 && clientX > 0 && clientY > 0;
    setPrimaryNavigationOpen(false);
    if (!pointerDismiss) {
      focusElementWithoutScroll(document.getElementById('openNavBtn'));
      return;
    }
    window.requestAnimationFrame(() => {
      const hit = document.elementFromPoint(clientX, clientY);
      const prompt = hit?.closest?.('#chatPrompt, #agenticTaskPrompt');
      if (!focusElementWithoutScroll(prompt)) focusElementWithoutScroll(document.getElementById('openNavBtn'));
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !document.body.classList.contains('nav-open')) return;
    setPrimaryNavigationOpen(false);
    document.getElementById('openNavBtn')?.focus();
  });

  document.addEventListener('keydown', handleConversationFindKeydown);
  document.addEventListener('click', (event) => {
    const target = event.target;
    const openButton = target?.closest?.('[data-conversation-find-open]');
    if (openButton) {
      event.preventDefault();
      openConversationFind(openButton.dataset.conversationFindOpen);
      return;
    }
    const prevButton = target?.closest?.('[data-conversation-find-prev]');
    if (prevButton) {
      event.preventDefault();
      moveConversationFind(prevButton.dataset.conversationFindPrev, -1);
      return;
    }
    const nextButton = target?.closest?.('[data-conversation-find-next]');
    if (nextButton) {
      event.preventDefault();
      moveConversationFind(nextButton.dataset.conversationFindNext, 1);
      return;
    }
    const closeButton = target?.closest?.('[data-conversation-find-close]');
    if (closeButton) {
      event.preventDefault();
      closeConversationFind(closeButton.dataset.conversationFindClose);
    }
  });
  document.addEventListener('input', (event) => {
    const input = event.target?.closest?.('[data-conversation-find-input]');
    if (!input) return;
    updateConversationFindQuery(input.dataset.conversationFindInput, input.value || '');
  });
  document.getElementById('view-agentic')?.addEventListener('toggle', handleAgenticLazyDetailsToggle, true);

  document.querySelectorAll('[data-quick-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.quickView));
  });

  document.getElementById('view-agentic')?.addEventListener('click', (event) => {
    const target = event.target;
    const approvalButton = target?.closest?.('[data-agentic-approval]');
    if (approvalButton) {
      event.preventDefault();
      event.stopPropagation();
      handleAgenticApprovalClick(approvalButton);
      return;
    }
    const runButton = target?.closest?.('[data-agentic-run-id]');
    if (runButton) {
      state.agenticSelectedRunId = String(runButton.getAttribute('data-agentic-run-id') || '');
      resetAgenticOutputScrollState();
      renderAgenticView();
      return;
    }
    const workspaceActionButton = target?.closest?.('[data-agentic-workspace-action]');
    if (workspaceActionButton) {
      event.preventDefault();
      event.stopPropagation();
      if (workspaceActionButton.disabled) return;
      openSelectedAgenticWorkspace(String(workspaceActionButton.getAttribute('data-agentic-workspace-action') || ''));
      return;
    }
    const gitModalClose = target?.closest?.('[data-agentic-git-modal-close]');
    if (gitModalClose || target?.getAttribute?.('data-agentic-git-modal-backdrop') != null) {
      event.preventDefault();
      event.stopPropagation();
      state.agenticGitModalOpen = false;
      renderAgenticView();
      return;
    }
    const gitDetailsButton = target?.closest?.('[data-agentic-git-details]');
    if (gitDetailsButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitDetailsButton.disabled) return;
      state.agenticGitModalOpen = true;
      renderAgenticView();
      return;
    }
    const gitRefreshButton = target?.closest?.('[data-agentic-git-refresh]');
    if (gitRefreshButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitRefreshButton.disabled) return;
      void refreshAgenticGit({ render: true });
      return;
    }
    const gitInitButton = target?.closest?.('[data-agentic-git-init]');
    if (gitInitButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitInitButton.disabled) return;
      void initSelectedAgenticGitRepository();
      return;
    }
    const gitScopeButton = target?.closest?.('[data-agentic-git-scope]');
    if (gitScopeButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitScopeButton.disabled) return;
      state.agenticGitScope = String(gitScopeButton.getAttribute('data-agentic-git-scope') || 'unstaged');
      void refreshAgenticGit({ render: true });
      return;
    }
    const gitFileButton = target?.closest?.('[data-agentic-git-file]');
    if (gitFileButton) {
      event.preventDefault();
      event.stopPropagation();
      state.agenticGitDiffPath = String(gitFileButton.getAttribute('data-agentic-git-file') || '').trim();
      void refreshAgenticGit({ render: true });
      return;
    }
    const gitActionButton = target?.closest?.('[data-agentic-git-action]');
    if (gitActionButton) {
      event.preventDefault();
      event.stopPropagation();
      if (gitActionButton.disabled) return;
      void runSelectedAgenticGitAction(gitActionButton);
      return;
    }
    if (target?.closest?.('#agenticWorkspacePickerBtn')) {
      selectAgenticWorkspace();
      return;
    }
    if (target?.closest?.('#newAgenticConversationBtn')) {
      startNewAgenticConversation();
      return;
    }
    const commandMenuItem = target?.closest?.('[data-agentic-command-menu-action]');
    if (commandMenuItem) {
      const action = String(commandMenuItem.getAttribute('data-agentic-command-menu-action') || '');
      state.agenticCommandMenuOpen = false;
      if (action === 'attach') {
        if (state.agenticRunning) return;
        renderAgenticView();
        setTimeout(() => document.getElementById('agenticFileInput')?.click(), 0);
        return;
      }
      if (action === 'command') {
        applyAgenticCommandDraft(commandMenuItem.getAttribute('data-agentic-command'));
        return;
      }
    }
    if (target?.closest?.('#attachAgenticFileBtn')) {
      if (state.agenticRunning) return;
      state.agenticCommandMenuOpen = !state.agenticCommandMenuOpen;
      renderAgenticView();
      return;
    }
    const removeAttachmentButton = target?.closest?.('[data-agentic-attachment-remove]');
    if (removeAttachmentButton) {
      removeAgenticAttachment(removeAttachmentButton.dataset.agenticAttachmentRemove);
      return;
    }
    if (target?.closest?.('#startAgenticRunBtn')) {
      startAgenticRun();
      return;
    }
    if (target?.closest?.('#cancelAgenticRunBtn')) {
      cancelAgenticRun();
      return;
    }
    if (state.agenticCommandMenuOpen && !target?.closest?.('#agenticCommandMenu')) {
      state.agenticCommandMenuOpen = false;
      renderAgenticView();
    }
  });
  document.getElementById('view-agentic')?.addEventListener('input', (event) => {
    if (event.target?.id === 'agenticTaskPrompt') {
      state.agenticTaskDraft = String(event.target.value || '');
      resizeAgenticPrompt(event.target);
    } else if (event.target?.id === 'agenticGitCommitMessage') {
      state.agenticGitCommitMessage = String(event.target.value || '');
    } else if (event.target?.id === 'agenticGitWorktreeName') {
      state.agenticGitWorktreeName = String(event.target.value || '');
    } else if (event.target?.id === 'agenticGitWorktreeBase') {
      state.agenticGitWorktreeBase = String(event.target.value || '');
    }
  });
  document.getElementById('view-agentic')?.addEventListener('change', (event) => {
    if (event.target?.id === 'agenticFileInput') {
      const files = event.target?.files;
      void addAgenticAttachmentFiles(files);
      if (event.target) event.target.value = '';
    }
    if (event.target?.id !== 'agenticModelSelect' || agenticModelLocked()) return;
    const selectedModel = String(event.target.value || '').trim();
    if (!agenticCapableModelRecords().some((row) => row.id === selectedModel)) return;
    state.agenticModel = selectedModel;
    renderAgenticView();
  });
  document.getElementById('view-agentic')?.addEventListener('keydown', (event) => {
    if (state.agenticGitModalOpen && event.key === 'Escape') {
      event.preventDefault();
      state.agenticGitModalOpen = false;
      renderAgenticView();
      return;
    }
    if (state.agenticCommandMenuOpen && event.key === 'Escape') {
      event.preventDefault();
      state.agenticCommandMenuOpen = false;
      renderAgenticView();
      return;
    }
    if (event.target?.id === 'agenticTaskPrompt' && event.key === 'Enter' && !event.shiftKey) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      if (state.agenticRunning) return;
      startAgenticRun();
    }
  });
  document.getElementById('view-agentic')?.addEventListener('paste', (event) => {
    if (event.target?.id !== 'agenticTaskPrompt' || state.agenticRunning) return;
    const files = chatAttachmentFilesFromClipboard(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void addAgenticAttachmentFiles(files);
  });

  chatFeature.bindEvents();
  window.addEventListener('resize', () => {
    renderWorkspaceModeUi();
    resizeWorkspacePrompt();
    resizeAgenticPrompt();
  });
  window.addEventListener('beforeunload', (event) => {
    if (knowledgeFeature.confirmNavigation('', { force: true, beforeUnload: true })) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('chat:citation-click', (event) => {
    void handleChatCitationClick(event);
  });

  knowledgeFeature.bindEvents();

  adminFeature.bindEvents();
}

function agenticSmokeRenderHookEnabled() {
  try {
    return readStoragePreference(
      AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY,
      LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY
    ) === '1';
  } catch {
    return false;
  }
}

function installAgenticSmokeRenderHook() {
  if (!agenticSmokeRenderHookEnabled()) return;
  window.__agenticSmokeRender = {
    renderRun(run) {
      const input = run && typeof run === 'object' ? run : {};
      const runId = agenticRunIdValue(input, 'agentic_smoke_run');
      return this.renderRuns({
        threadId: input.threadId || input.thread_id || 'agentic-smoke-thread',
        selectedRunId: runId,
        activeRunId: runId,
        running: String(input.status || '').toLowerCase() === 'running',
        runs: [{ ...input, runId }]
      });
    },
    renderRuns(input) {
      input = input && typeof input === 'object' ? input : {};
      const rows = Array.isArray(input.runs) ? input.runs : [];
      const threadId = String(input.threadId || input.thread_id || 'agentic-smoke-thread').trim();
      const activeRunId = String(input.activeRunId || input.active_run_id || '').trim();
      const selectedRunId = Object.prototype.hasOwnProperty.call(input, 'selectedRunId')
        ? String(input.selectedRunId || '').trim()
        : activeRunId;
      state.view = 'agentic';
      state.agenticWorkspaceId = 'agentic-smoke-workspace';
      state.agenticWorkspaceDisplayName = 'Agentic Smoke Workspace';
      state.agenticWorkspaceRootLabel = 'D:\\Study\\local_client';
      state.agenticThreadId = threadId;
      state.agenticApprovals = Array.isArray(input.approvals) ? input.approvals : [];
      state.agenticFinalizedApprovalIds = Array.isArray(input.finalizedApprovalIds) ? input.finalizedApprovalIds : [];
      state.agenticApprovalsLoaded = input.approvalsLoaded !== false;
      state.agenticApprovalsRefreshing = input.approvalsRefreshing === true;
      state.agenticRunning = input.running === true || rows.some((row) => (
        agenticRunIdValue(row) === activeRunId && String(row?.status || '').toLowerCase() === 'running'
      ));
      state.agenticRunId = activeRunId;
      state.agenticSelectedRunId = selectedRunId;
      const localRunById = new Map((Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
        .map((row) => [agenticRunIdValue(row), row])
        .filter(([id]) => id));
      state.agenticRuns = rows.map((row, index) => {
        const item = row && typeof row === 'object' ? row : {};
        const itemRunId = agenticRunIdValue(item, `agentic_smoke_run_${index}`);
        const itemThreadId = String(item.threadId || item.thread_id || threadId).trim();
        const normalized = {
          runId: itemRunId,
          threadId: itemThreadId,
          thread_id: itemThreadId,
          status: item.status || 'running',
          prompt: item.prompt || item.task || 'Agentic smoke render',
          rawPrompt: item.rawPrompt || item.raw_prompt || '',
          raw_prompt: item.rawPrompt || item.raw_prompt || '',
          ...(item.agenticCommand || item.agentic_command ? {
            agenticCommand: item.agenticCommand || item.agentic_command,
            agentic_command: item.agentic_command || item.agenticCommand
          } : {}),
          liveOutput: item.liveOutput || '',
          liveThinking: item.liveThinking || '',
          finalText: item.finalText || item.final_text || '',
          error: item.error || '',
          errorDetails: item.errorDetails || item.error_details || null,
          errorLog: Array.isArray(item.errorLog || item.error_log) ? [...(item.errorLog || item.error_log)] : [],
          agenticEvents: Array.isArray(item.agenticEvents || item.events) ? [...(item.agenticEvents || item.events)] : [],
          startedAt: item.startedAt || item.createdAt || new Date().toISOString(),
          completedAt: item.completedAt || item.updatedAt || item.startedAt || item.createdAt || new Date().toISOString()
        };
        return mergeAgenticRunPreservingLocal(normalized, localRunById.get(itemRunId));
      });
      renderViews();
      updateView();
      return this.snapshot();
    },
    completeRun(run) {
      const input = run && typeof run === 'object' ? run : {};
      const runId = agenticRunIdValue(input, state.agenticRunId || state.agenticSelectedRunId);
      const existing = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
        .find((row) => agenticRunIdValue(row) === runId);
      if (!runId || !existing) return this.snapshot();
      const finalEvents = mergeAgenticFinalEventList(
        agenticRunEventList(existing),
        Array.isArray(input.agenticEvents || input.events) ? (input.agenticEvents || input.events) : []
      );
      updateAgenticRun(runId, {
        ...input,
        runId,
        status: input.status || 'completed',
        finalText: input.finalText || input.final_text || existing.finalText || '',
        liveOutput: input.liveOutput || input.live_output || input.finalText || input.final_text || existing.liveOutput || '',
        agenticEvents: finalEvents,
        error: input.error || existing.error || '',
        errorDetails: input.errorDetails || input.error_details || existing.errorDetails || existing.error_details || null,
        completedAt: input.completedAt || new Date().toISOString()
      });
      state.agenticRunning = false;
      state.agenticStreamRequestId = '';
      state.agenticRunId = runId;
      state.agenticSelectedRunId = runId;
      if (!flushAgenticMessagesRender() && !renderAgenticRunMessagesFromState(runId)) {
        renderAgenticMessages();
      }
      renderAgenticView({ preserveMessages: true, refreshRunId: runId });
      return this.snapshot();
    },
    appendEvent(event) {
      const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
      const type = String(event?.type || '').trim();
      let patched = false;
      appendAgenticRunEvent(runId, event);
      if (event?.reasoning) {
        appendAgenticRunThinking(runId, event.reasoning);
        patched = appendAgenticLiveThinking(runId, event.reasoning) || patched;
      }
      if (event?.text || event?.delta) {
        const chunk = event.text || event.delta;
        appendAgenticRunOutput(runId, chunk);
        if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
          patched = appendAgenticLiveOutput(runId, chunk) || patched;
        }
      }
      if (!patched || !agenticEventCanPatchLiveTranscript(type)) {
        if (!renderAgenticRunMessagesFromState(runId)) renderAgenticMessages();
      }
      return this.snapshot();
    },
    streamEvent(event) {
      const input = event && typeof event === 'object' ? event : {};
      const streamRequestId = String(input.streamRequestId || state.agenticStreamRequestId || 'agentic-smoke-stream').trim();
      state.agenticStreamRequestId = streamRequestId;
      handleAgenticStream({ ...input, streamRequestId });
      flushAgenticMessagesRender();
      return this.snapshot();
    },
    resetScroll() {
      resetAgenticOutputScrollState();
      return this.scrollSnapshot();
    },
    scrollSnapshot() {
      const box = agenticOutputScrollElement(document.getElementById('agenticMessages'));
      const stage = document.querySelector('#view-agentic .agentic-message-stage');
      return {
        pinned: Boolean(state.agenticPinnedToBottom),
        scrollTop: Math.round(Number(box?.scrollTop || 0)),
        maxTop: Math.round(scrollMaxTop(box)),
        scrollHeight: Math.round(Number(box?.scrollHeight || 0)),
        clientHeight: Math.round(Number(box?.clientHeight || 0)),
        overflowY: box ? String(window.getComputedStyle(box).overflowY || '') : '',
        stageScrollTop: Math.round(Number(stage?.scrollTop || 0)),
        stageScrollHeight: Math.round(Number(stage?.scrollHeight || 0)),
        stageClientHeight: Math.round(Number(stage?.clientHeight || 0)),
        stageOverflowY: stage ? String(window.getComputedStyle(stage).overflowY || '') : '',
        distanceFromBottom: Math.round(scrollDistanceFromBottom(box)),
        jumpHidden: Boolean(document.getElementById('agenticJumpToLatestBtn')?.hidden)
      };
    },
    snapshot() {
      const box = document.getElementById('agenticMessages');
      const run = selectedAgenticRun();
      return {
        reasoningSegments: box ? box.querySelectorAll('[data-agentic-segment-kind="reasoning"]').length : 0,
        liveThinkingHosts: box ? box.querySelectorAll('[data-agentic-live-thinking="true"]').length : 0,
        liveThinkingSegmentId: box?.querySelector('[data-agentic-live-thinking="true"]')?.dataset?.agenticSegmentId || '',
        ...snapshotAgenticRenderCounters(),
        approvalControlCount: box ? box.querySelectorAll('[data-agentic-approval]').length : 0,
        approvalIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval') || '')) : [],
        approvalRunIds: box ? [...box.querySelectorAll('[data-agentic-approval]')].map((button) => String(button.getAttribute('data-agentic-approval-run-id') || '')) : [],
        eventTypes: agenticRunEventList(run).map((event) => String(event?.type || event?.event || '')),
        finalText: String(run?.finalText || run?.final_text || ''),
        text: box?.innerText || ''
      };
    }
  };
}

const SHUTDOWN_PHASES = {
  starting: { progress: 5, status: '종료 준비 중', detail: '종료 요청을 확인하고 새 작업 접수를 중지합니다.' },
  canceling_jobs: { progress: 18, status: '대기 작업 취소 중', detail: '추가 큐 작업과 진행 중인 네트워크 요청을 정리합니다.' },
  stopping_provider: { progress: 32, status: '서비스 정리 중', detail: '새 요청을 차단하고 로컬 서비스를 안전하게 닫습니다.' },
  canceling_queue: { progress: 44, status: 'GPU 대기열 취소 중', detail: '아직 시작하지 않은 GPU 작업을 취소합니다.' },
  waiting_for_gpu: { progress: 58, status: '현재 GPU 작업 완료 대기 중', detail: '현재 실행 중인 GPU 작업 한 건이 끝나면 바로 종료합니다.' },
  stopping_gpu: { progress: 72, status: 'GPU 프로세스 정리 중', detail: '완료된 GPU 작업의 런타임과 프로세스를 분리 종료합니다.' },
  closing_storage: { progress: 86, status: '벡터 저장소 정리 중', detail: '검색 인덱스와 저장소 연결을 안전하게 닫습니다.' },
  closing_database: { progress: 94, status: '데이터베이스 정리 중', detail: '남은 데이터베이스 연결을 마무리합니다.' },
  complete: { progress: 100, status: '종료 준비 완료', detail: '정리가 완료되었습니다. 앱을 종료합니다.' }
};

let shutdownStartedAt = 0;
let shutdownElapsedTimer: any = null;

function formatShutdownElapsed(value) {
  const totalSeconds = Math.max(0, Math.floor(Number(value || 0) / 1000));
  if (totalSeconds < 60) return `${totalSeconds}초`;
  return `${Math.floor(totalSeconds / 60)}분 ${totalSeconds % 60}초`;
}

function renderShutdownProgress(progress: any = {}) {
  const overlay = document.getElementById('shutdownOverlay');
  if (!overlay) return;
  const phase = String(progress.phase || 'starting');
  const phaseView = SHUTDOWN_PHASES[phase] || SHUTDOWN_PHASES.starting;
  const now = Date.now();
  if (!shutdownStartedAt) shutdownStartedAt = now - Math.max(0, Number(progress.elapsedMs || 0));
  document.documentElement.classList.add('app-shutting-down');
  overlay.hidden = false;
  overlay.dataset.phase = phase;

  const title = document.getElementById('shutdownTitle');
  const detail = document.getElementById('shutdownDetail');
  const status = document.getElementById('shutdownStatus');
  const elapsed = document.getElementById('shutdownElapsed');
  const progressNode = document.getElementById('shutdownProgress');
  const progressBar = document.getElementById('shutdownProgressBar');
  if (title) {
    title.textContent = phase === 'waiting_for_gpu'
      ? '현재 GPU 작업을 마치는 중입니다'
      : '안전하게 종료하는 중입니다';
  }
  if (detail) {
    const canceledQueued = Math.max(0, Number(progress.canceledQueued || 0));
    detail.textContent = canceledQueued > 0 && phase === 'canceling_queue'
      ? `${canceledQueued}개의 대기 GPU 작업을 취소했습니다. 현재 작업만 완료한 뒤 종료합니다.`
      : phaseView.detail;
  }
  if (status) status.textContent = phaseView.status;
  if (progressNode) {
    progressNode.setAttribute('aria-valuenow', String(phaseView.progress));
    progressNode.setAttribute('aria-valuetext', phaseView.status);
  }
  if (progressBar) progressBar.style.width = `${phaseView.progress}%`;

  const updateElapsed = () => {
    if (elapsed) elapsed.textContent = formatShutdownElapsed(Date.now() - shutdownStartedAt);
  };
  updateElapsed();
  if (!shutdownElapsedTimer && phase !== 'complete') {
    shutdownElapsedTimer = setInterval(updateElapsed, 1000);
  }
  if (phase === 'complete' && shutdownElapsedTimer) {
    clearInterval(shutdownElapsedTimer);
    shutdownElapsedTimer = null;
  }
}

async function bootstrap() {
  renderViews();
  updateView();
  bindEvents();
  installAgenticSmokeRenderHook();
  syncChatControls();
  adminFeature.syncConfigForm();

  const appApi = getAppApi();
  if (!appApi) {
    showRendererBootstrapWarning(
      'Electron preload bridge is unavailable. 앱을 PersonalArchive.exe로 실행했는지, 또는 보안 프로그램이 preload script를 차단했는지 확인하세요.',
      'danger'
    );
    return;
  }

  if (typeof appApi.onChatStream === 'function') {
    appApi.onChatStream(handleChatStream);
  }
  if (typeof appApi.onWikiMaterializeStream === 'function') {
    appApi.onWikiMaterializeStream(knowledgeFeature.handleMaterializeStream);
  }
  if (typeof appApi.onShutdownProgress === 'function') {
    appApi.onShutdownProgress(renderShutdownProgress);
  }

  await loadPromptResources();

  try {
    state.configSnapshot = await appApi.getRuntimeConfig();
    applyInitialChatDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
    syncChatControls();
    adminFeature.syncConfigForm();
  } catch (err) {
    showRendererBootstrapWarning(`초기 설정을 불러오지 못했습니다: ${err.message}`, 'warning');
  }

  const settled = await Promise.allSettled([
    adminFeature.refreshConfig(),
    adminFeature.refreshStatus(),
    refreshHistory({ forceScrollToBottom: true }),
    knowledgeFeature.refreshStats(),
    refreshJobs(),
    adminFeature.refreshTokenMeta(),
    refreshRuntimeModels(),
    adminFeature.refreshModelCatalog(),
    adminFeature.refreshSkills(),
    adminFeature.refreshAgenticTools(),
    adminFeature.refreshAgenticMcp(),
    restoreAgenticWorkspaceSelection()
  ]);
  const failed = settled
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.status === 'rejected');
  if (failed.length) {
    const first = failed[0].entry as any;
    const message = first.reason?.message || String(first.reason || 'renderer_initialization_failed');
    showRendererBootstrapWarning(`일부 초기 화면 데이터를 불러오지 못했습니다: ${message}`, 'warning');
  }

  if (jobsPollTimer) clearInterval(jobsPollTimer);
  jobsPollTimer = setInterval(() => {
    refreshJobs().catch(() => {});
  }, 2500);
}

bootstrap().catch((err) => {
  adminFeature.showNotice(`초기화 실패: ${err.message}`, 'danger');
  showChatNotice(`초기화 실패: ${err.message}`, 'danger');
});
