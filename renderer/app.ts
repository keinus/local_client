const { createKnowledgeFeature } = require('./features/knowledge');
const { createAgenticTranscript } = require('./features/agentic/transcript');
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
const AGENTIC_COMMAND_MENU_ITEMS = Object.freeze([
  { action: 'attach', label: '파일 첨부' },
  { command: 'plan', label: '플랜' },
  { command: 'design', label: '디자인' },
  { command: 'misra', label: 'MISRA' },
  { command: 'review', label: '리뷰' },
  { command: 'debug', label: '디버그' },
  { command: 'delegate', label: '분담' }
]);

const { createConversationFindState, createRendererState } = require('./state');

const state = createRendererState({
  initialAgenticThreadId: loadStoredAgenticThreadId() || createNewAgenticThreadId()
});

let knowledgeFeature = null;


const { createModelService } = require('./shared/models');
const { createJobService } = require('./shared/jobs');
const { createChatFeature } = require('./features/chat');
const { createAdminFeature } = require('./features/admin');

let adminFeature = null;
let chatFeature = null;

const modelService = createModelService({
  state,
  getAppApi,
  getCurrentConfig: currentConfig,
  onRuntimeModelsChanged() {
    chatFeature.onModelsChanged();
    if (!state.modelOptionsLoading && state.view === 'agentic') renderAgenticView();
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
let agenticMessagesRenderFrame = 0;
let agenticMessagesFullRenderCount = 0;
let agenticRunPartialRenderCount = 0;
let agenticLiveOutputAppendCount = 0;
let agenticLiveThinkingPatchCount = 0;
let agenticLivePostMutationFrame = 0;
let agenticOutputMutationObserver: MutationObserver | null = null;
let agenticLazyCodeByKey = new Map();

function scheduleAgenticMessagesRender() {
  if (agenticMessagesRenderFrame) return;
  agenticMessagesRenderFrame = window.requestAnimationFrame(() => {
    agenticMessagesRenderFrame = 0;
    if (!renderAgenticRunMessagesFromState()) renderAgenticMessages();
  });
}

function flushAgenticMessagesRender() {
  if (!agenticMessagesRenderFrame) return;
  window.cancelAnimationFrame(agenticMessagesRenderFrame);
  agenticMessagesRenderFrame = 0;
  if (!renderAgenticRunMessagesFromState()) renderAgenticMessages();
}

function createNewAgenticThreadId() {
  return `agentic-${Date.now()}`;
}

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

function resizeAgenticPrompt(promptEl = document.getElementById('agenticTaskPrompt')) {
  resizePromptElement(promptEl);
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

function hasDuplicateAgenticAttachment(attachment) {
  const key = chatAttachmentDuplicateKey(attachment);
  if (!key) return false;
  return (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])
    .some((row) => chatAttachmentDuplicateKey(row) === key);
}

async function addAgenticAttachmentFiles(fileList) {
  if (state.agenticRunning) return;
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  const current = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
  const room = Math.max(0, CHAT_ATTACHMENT_MAX_COUNT - current.length);
  if (!room) {
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      { type: 'attachment_error', message: `첨부는 최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지 가능합니다.` }
    ];
    renderAgenticView();
    return;
  }
  let added = 0;
  const errors = [];
  state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0)) + 1;
  renderAgenticAttachmentPreview();
  try {
    for (const file of files.slice(0, room)) {
      try {
        if ((Array.isArray(state.agenticAttachments) ? state.agenticAttachments : []).length >= CHAT_ATTACHMENT_MAX_COUNT) break;
        if (isChatImageFile(file)) {
          if (typeof window.appApi?.saveChatAttachment !== 'function') {
            throw new Error('이미지 첨부 저장 기능을 사용할 수 없습니다.');
          }
          const prepared = await prepareChatImageAttachment(file);
          const saved = await window.appApi.saveChatAttachment(prepared);
          const nextAttachment = {
            ...chatAttachmentMetadata(saved),
            kind: 'image',
            dataUrl: prepared.dataUrl,
            thumbnailDataUrl: saved?.thumbnailDataUrl || prepared.thumbnailDataUrl,
            clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
          };
          if (hasDuplicateAgenticAttachment(nextAttachment)) continue;
          if (state.agenticAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          state.agenticAttachments.push(nextAttachment);
        } else {
          const prepared = await prepareChatTextAttachment(file);
          if (state.agenticAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          state.agenticAttachments.push({
            ...chatAttachmentMetadata(prepared),
            text: prepared.text,
            clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
          });
        }
        added += 1;
        renderAgenticAttachmentPreview();
        await nextPaintFrame();
      } catch (err) {
        errors.push(err.message || '첨부에 실패했습니다.');
      }
    }
  } finally {
    state.agenticAttachmentPendingCount = Math.max(0, Number(state.agenticAttachmentPendingCount || 0) - 1);
    renderAgenticAttachmentPreview();
  }
  if (files.length > room) {
    errors.push(`최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지만 첨부했습니다.`);
  }
  if (added || errors.length) {
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      ...(added ? [{ type: 'attachment_added', message: `첨부 ${added}개를 추가했습니다.` }] : []),
      ...errors.map((message) => ({ type: 'attachment_error', message }))
    ];
    renderAgenticView();
  }
}

function removeAgenticAttachment(clientId) {
  const id = String(clientId || '').trim();
  state.agenticAttachments = (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])
    .filter((row) => String(row?.clientId || row?.id || '') !== id);
  renderAgenticAttachmentPreview();
}

function renderAgenticAttachmentPreview() {
  const host = document.getElementById('agenticAttachmentPreview');
  const attachBtn = document.getElementById('attachAgenticFileBtn');
  const attachments = Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [];
  if (attachBtn) {
    attachBtn.disabled = state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 || !state.agenticWorkspaceId || attachments.length >= CHAT_ATTACHMENT_MAX_COUNT;
  }
  if (!host) return;
  host.classList.toggle('hidden', !attachments.length);
  if (!attachments.length) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = attachments.map((attachment, index) => {
    const kind = String(attachment?.kind || '') === 'text' ? 'text' : 'image';
    const label = attachment.name || (kind === 'text' ? `Text ${index + 1}` : `Image ${index + 1}`);
    const src = attachment.thumbnailDataUrl || attachment.dataUrl || '';
    const removeId = attachment.clientId || attachment.id || '';
    const detail = kind === 'text'
      ? `${formatBytesCompact(attachment.size)} · ${formatCharsCompact(attachment.textLength)}`
      : attachment.width && attachment.height ? `${attachment.width}x${attachment.height}` : '';
    const media = kind === 'text'
      ? '<span class="chat-attachment-icon" aria-hidden="true">TXT</span>'
      : `<img src="${escAttr(src)}" alt="${escAttr(label)}" />`;
    return `
      <figure class="chat-attachment-chip ${kind === 'text' ? 'text-attachment' : ''}">
        ${media}
        <figcaption>
          <span class="chat-attachment-name" title="${escAttr(label)}">${esc(label)}</span>
          <span class="chat-attachment-size">${esc(detail || attachment.mime || kind)}</span>
        </figcaption>
        <button type="button" class="chat-attachment-remove" data-agentic-attachment-remove="${escAttr(removeId)}" aria-label="Remove attachment">×</button>
      </figure>
    `;
  }).join('');
}

function agenticThreadModel(threadId = state.agenticThreadId) {
  const wantedThreadId = String(threadId || '').trim();
  const currentWorkspaceId = String(state.agenticWorkspaceId || '').trim();
  if (!wantedThreadId || !currentWorkspaceId) return '';
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
    .find((row) => (
      agenticRunWorkspaceId(row) === currentWorkspaceId &&
      agenticRunThreadId(row) === wantedThreadId &&
      String(row?.model || '').trim()
    ));
  return String(run?.model || '').trim();
}

function agenticModelLocked() {
  return Boolean(agenticThreadModel());
}

function resolveAgenticModelSelection() {
  const lockedModel = agenticThreadModel();
  if (lockedModel) return lockedModel;
  const current = String(state.agenticModel || '').trim();
  const capable = agenticCapableModelRecords();
  return capable.find((row) => row.id === current)?.id || defaultAgenticModelId();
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


function agenticStatusTone(status) {
  const value = String(status || '').toLowerCase();
  if (value === 'completed' || value === 'succeeded' || value === 'success') return 'good';
  if (value === 'running' || value === 'queued' || value === 'pending') return 'info';
  if (value === 'waiting_approval') return 'warning';
  if (value === 'failed' || value === 'error') return 'danger';
  if (value === 'canceled' || value === 'cancelled') return 'warning';
  return 'subtle';
}


function renderAgenticCommandMenu(disabled) {
  const isDisabled = disabled === true;
  const open = state.agenticCommandMenuOpen === true && !isDisabled;
  const menu = open ? `
    <div id="agenticCommandMenu" class="agentic-command-menu" role="menu" aria-label="Agentic command menu">
      ${AGENTIC_COMMAND_MENU_ITEMS.map((item) => {
        if (item.action === 'attach') {
          return `<button type="button" role="menuitem" data-agentic-command-menu-action="attach">${esc(item.label)}</button>`;
        }
        const token = agenticCommandToken(item.command);
        return `<button type="button" role="menuitem" data-agentic-command-menu-action="command" data-agentic-command="${escAttr(item.command)}"><span>${esc(item.label)}</span><small>${esc(token)}</small></button>`;
      }).join('')}
    </div>
  ` : '';
  return `
    <button type="button" id="attachAgenticFileBtn" class="composer-attach-btn" title="작업 메뉴" aria-label="작업 메뉴" aria-haspopup="menu" aria-expanded="${open ? 'true' : 'false'}" ${isDisabled ? 'disabled' : ''}>
      <span aria-hidden="true">+</span>
    </button>
    ${menu}
  `;
}

function applyAgenticCommandDraft(commandName) {
  const command = canonicalAgenticCommandName(commandName);
  const token = agenticCommandToken(command);
  if (!token || state.agenticRunning) return;
  const promptEl = document.getElementById('agenticTaskPrompt');
  const current = String(promptEl?.value || state.agenticTaskDraft || '');
  const parsed = agenticCommandFromPrompt(current);
  const body = String(parsed ? parsed.prompt : current).trimStart();
  const next = body ? `${token} ${body}` : `${token} `;
  state.agenticTaskDraft = next;
  state.agenticCommandMenuOpen = false;
  renderAgenticView();
  setTimeout(() => {
    const nextPromptEl: any = document.getElementById('agenticTaskPrompt');
    if (!nextPromptEl) return;
    nextPromptEl.focus();
    nextPromptEl.value = next;
    const end = next.length;
    if (typeof nextPromptEl.setSelectionRange === 'function') {
      nextPromptEl.setSelectionRange(end, end);
    }
    resizeAgenticPrompt(nextPromptEl);
  }, 0);
}


function agenticRunMatchesCurrentThread(run) {
  const currentThreadId = String(state.agenticThreadId || '').trim();
  return Boolean(currentThreadId && agenticRunThreadId(run) === currentThreadId);
}

function selectedAgenticRun(options: any = {}) {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  if (!runs.length) return null;
  const selectedId = String(state.agenticSelectedRunId || state.agenticRunId || '').trim();
  if (selectedId) {
    const selected = runs.find((run) => agenticRunIdValue(run) === selectedId);
    if (selected) return selected;
  }
  return options.fallbackToFirst === true ? runs[0] || null : null;
}

function activeAgenticRun() {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const currentId = String(state.agenticRunId || '').trim();
  return (currentId ? runs.find((run) => agenticRunIdValue(run) === currentId) : null) || selectedAgenticRun();
}

function explicitlySelectedAgenticRun() {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const selectedId = String(state.agenticSelectedRunId || '').trim();
  if (!selectedId) return null;
  return runs.find((run) => agenticRunIdValue(run) === selectedId) || null;
}

function latestCurrentThreadAgenticRun() {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const currentThreadId = String(state.agenticThreadId || '').trim();
  if (!currentThreadId) return null;
  return runs.find((run) => agenticRunThreadId(run) === currentThreadId) || null;
}

function agenticTodoPanelRun() {
  const active = activeAgenticRun();
  const activeStatus = String(active?.status || '').trim().toLowerCase();
  if (state.agenticRunning || activeStatus === 'running' || activeStatus === 'waiting_approval') return active;
  return explicitlySelectedAgenticRun() || latestCurrentThreadAgenticRun() || active;
}

function updateAgenticRun(runId, patch) {
  const id = String(runId || '').trim();
  if (!id) return;
  state.agenticRuns = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).map((run) => (
    agenticRunIdValue(run) === id ? { ...run, ...(patch || {}) } : run
  ));
}

function appendAgenticRunOutput(runId, text) {
  const id = String(runId || '').trim();
  const chunk = String(text || '');
  if (!id || !chunk) return;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
  const previous = String(run?.liveOutput || '');
  updateAgenticRun(id, {
    liveOutput: `${previous}${chunk}`,
    updatedAt: new Date().toISOString()
  });
}

function appendAgenticRunThinking(runId, text) {
  const id = String(runId || '').trim();
  const chunk = String(text || '');
  if (!id || !chunk) return;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
  const previous = String(run?.liveThinking || run?.thinking || run?.reasoning || '');
  updateAgenticRun(id, {
    liveThinking: appendAgenticReasoningChunk(previous, chunk),
    updatedAt: new Date().toISOString()
  });
}

function appendAgenticRunEvent(runId, event) {
  const id = String(runId || '').trim();
  if (!id || !event || typeof event !== 'object') return;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id);
  const events = mergeAgenticRunEventList(
    Array.isArray(run?.agenticEvents) ? run.agenticEvents : Array.isArray(run?.events) ? run.events : [],
    event
  );
  updateAgenticRun(id, {
    agenticEvents: events,
    updatedAt: new Date().toISOString()
  });
}



function agenticLazyCodeValueHasContent(value) {
  if (value == null) return false;
  if (typeof value === 'string') return Boolean(value.trim());
  if (typeof value === 'number' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value).length > 0;
  return Boolean(String(value || '').trim());
}

function agenticLazyCodeKey(runId, segmentId, part) {
  return [runId || 'run', segmentId || 'segment', part || 'body'].join('::');
}

function resetAgenticLazyCodeRegistry() {
  agenticLazyCodeByKey = new Map();
}

function registerAgenticLazyCode(key, value) {
  if (!key || !agenticLazyCodeValueHasContent(value)) return false;
  agenticLazyCodeByKey.set(String(key), { value, text: '' });
  return true;
}

function agenticLazyCodeText(key) {
  const row = agenticLazyCodeByKey.get(String(key || ''));
  if (!row) return '';
  if (!row.text) {
    row.text = agenticSegmentDataText(row.value);
  }
  return row.text;
}

function renderAgenticLazyCodeBlock(value, key, options: any = {}) {
  if (!registerAgenticLazyCode(key, value)) return '';
  if (options.renderNow === true) {
    return `<pre class="agentic-segment-code">${esc(agenticLazyCodeText(key))}</pre>`;
  }
  return `<div class="agentic-segment-code-slot" data-agentic-lazy-code-host="${escAttr(key)}"></div>`;
}

function hydrateAgenticLazyCodeHosts(root) {
  if (!root) return;
  root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
    const key = String(host.getAttribute('data-agentic-lazy-code-host') || '').trim();
    if (!key || host.querySelector?.('.agentic-segment-code')) return;
    const text = agenticLazyCodeText(key);
    host.innerHTML = text ? `<pre class="agentic-segment-code">${esc(text)}</pre>` : '';
  });
}

function clearAgenticLazyCodeHosts(root) {
  if (!root) return;
  root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
    host.innerHTML = '';
  });
}

function revealAgenticLazyFindMatches(root, query) {
  const needle = String(query || '').trim().toLocaleLowerCase();
  if (!root || !needle) return;
  root.querySelectorAll?.('[data-agentic-lazy-code-host]')?.forEach((host) => {
    const key = String(host.getAttribute('data-agentic-lazy-code-host') || '').trim();
    if (!key || !agenticLazyCodeText(key).toLocaleLowerCase().includes(needle)) return;
    const details = host.closest?.('.agentic-segment-details, .agentic-step-activity-details');
    if (details instanceof HTMLDetailsElement) details.open = true;
    hydrateAgenticLazyCodeHosts(details || host.parentElement || host);
  });
}

function handleAgenticLazyDetailsToggle(event) {
  const details = event?.target;
  if (!details?.matches?.('.agentic-segment-details, .agentic-step-activity-details')) return;
  if (!details.querySelector?.('[data-agentic-lazy-code-host]')) return;
  if (details.open) hydrateAgenticLazyCodeHosts(details);
  else clearAgenticLazyCodeHosts(details);
}


function renderAgenticTodoRows(output, options: any = {}) {
  const todos = agenticTodosFromOutput(output);
  if (!todos.length) return '';
  const rawLimit = Number(options?.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : todos.length;
  const visibleTodos = todos.slice(0, limit);
  const hiddenCount = Math.max(0, todos.length - visibleTodos.length);
  const listClasses = [
    'agentic-segment-todos',
    options?.compact ? 'compact' : '',
    hiddenCount ? 'has-more' : ''
  ].filter(Boolean).join(' ');
  return `
    <ul class="${escAttr(listClasses)}" data-agentic-todo-visible-count="${escAttr(visibleTodos.length)}" data-agentic-todo-total-count="${escAttr(todos.length)}">
      ${visibleTodos.map((todo) => {
        const status = String(todo?.status || 'pending').trim() || 'pending';
        const evidence = agenticTodoEvidenceText(todo);
        const completed = status === 'completed';
        const content = String(todo?.content || '');
        return `
          <li class="agentic-todo-row" data-agentic-todo-status="${escAttr(status)}" data-agentic-todo-evidence="${evidence ? 'true' : 'false'}">
            <span class="pill ${agenticTodoStatusTone(todo)}">${esc(agenticTodoStatusLabel(todo))}</span>
            <span class="agentic-todo-copy">
              <span class="agentic-todo-content" title="${escAttr(content)}">${esc(content)}</span>
              ${evidence
                ? `<span class="agentic-todo-evidence" title="${escAttr(evidence)}">근거: ${esc(evidence)}</span>`
                : completed ? '<span class="agentic-todo-evidence missing">완료 근거 없음</span>' : ''}
            </span>
          </li>
        `;
      }).join('')}
      ${hiddenCount ? `
        <li class="agentic-todo-more-row" data-agentic-todo-hidden-count="${escAttr(hiddenCount)}">
          <span class="pill">+${esc(formatNumber(hiddenCount))}</span>
          <span class="agentic-todo-more-copy">${esc(`${formatNumber(hiddenCount)} more tasks`)}</span>
        </li>
      ` : ''}
    </ul>
  `;
}

function appendAgenticFinalReplayChunk(runId, text) {
  const id = String(runId || '').trim();
  const chunk = String(text || '');
  if (!id || !chunk) return;
  const buffers = state.agenticFinalReplayChunksByRunId || {};
  const chunks = Array.isArray(buffers[id]) ? buffers[id] : [];
  chunks.push(chunk);
  buffers[id] = chunks;
  state.agenticFinalReplayChunksByRunId = buffers;
}

function takeAgenticFinalReplayText(runId) {
  const id = String(runId || '').trim();
  if (!id) return '';
  const buffers = state.agenticFinalReplayChunksByRunId || {};
  const chunks = Array.isArray(buffers[id]) ? buffers[id] : [];
  delete buffers[id];
  state.agenticFinalReplayChunksByRunId = buffers;
  return chunks.join('');
}

function clearAgenticFinalReplay(runId) {
  const id = String(runId || '').trim();
  if (!id || !state.agenticFinalReplayChunksByRunId?.[id]) return;
  const buffers = state.agenticFinalReplayChunksByRunId || {};
  delete buffers[id];
  state.agenticFinalReplayChunksByRunId = buffers;
}


function currentAgenticRunIdForApproval() {
  const active = activeAgenticRun();
  return String(agenticRunIdValue(active) || state.agenticRunId || state.agenticSelectedRunId || '').trim();
}

function renderAgenticRunList() {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  if (!runs.length) {
    return '<p class="empty-note">저장된 Agentic 실행 기록이 없습니다.</p>';
  }
  const selected = selectedAgenticRun();
  return `
    <div class="agentic-run-list">
      ${runs.map((run) => {
        const runId = agenticRunIdValue(run);
        const status = String(run?.status || 'completed');
        const active = selected && agenticRunIdValue(selected) === runId;
        const time = agenticRunTimeLabel(run?.completedAt || run?.startedAt || run?.createdAt);
        const currentThread = agenticRunMatchesCurrentThread(run);
        const commandBadge = renderAgenticCommandBadge(run, { compact: true });
        return `
          <button type="button" class="agentic-run-item ${active ? 'active' : ''}" data-agentic-run-id="${escAttr(runId)}" ${active ? 'aria-current="true"' : ''}>
            <span class="agentic-run-item-main">
              <strong>${esc(agenticRunTitle(run))}</strong>
            </span>
            <span class="agentic-run-item-meta">
              ${commandBadge}
              <span class="pill ${agenticStatusTone(status)}">${esc(status)}</span>
              ${currentThread ? '<span class="pill subtle">현재 대화</span>' : ''}
              ${time ? `<span>${esc(time)}</span>` : ''}
            </span>
          </button>
        `;
      }).join('')}
    </div>
  `;
}

function renderAgenticApprovalList(approvals) {
  if (!approvals.length) {
    return '<p class="empty-note agentic-approval-empty">대기 중인 승인이 없습니다.</p>';
  }
  return approvals.map((approval) => {
    const id = String(approval?.id || '');
    const runId = String(approval?.runId || approval?.run_id || '').trim();
    const busy = (Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).includes(id);
    return `
      <article class="agentic-approval-item">
        <span class="agentic-approval-status-dot" aria-hidden="true"></span>
        <span class="agentic-approval-content">
          <strong>${esc(approval?.operation || approval?.kind || 'approval')}</strong>
          <span>${esc(approval?.summary || approval?.path || id)}</span>
          <small>${busy ? '처리 중...' : '이 실행을 계속하려면 검토하세요.'}</small>
        </span>
        <div class="agentic-approval-actions">
          <button type="button" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="approve" ${busy ? 'disabled' : ''}>승인</button>
          <button type="button" class="secondary danger" data-agentic-approval="${escAttr(id)}" data-agentic-approval-run-id="${escAttr(runId)}" data-agentic-decision="reject" ${busy ? 'disabled' : ''}>거절</button>
        </div>
      </article>
    `;
  }).join('');
}

function agenticApprovalRowsForRun(run, approvals) {
  const rows = Array.isArray(approvals) ? approvals : [];
  const runId = agenticRunIdValue(run);
  const status = String(run?.status || '').trim().toLowerCase();
  const eventApprovalIds = new Set(agenticRunEventList(run)
    .filter(agenticEventRequiresApproval)
    .map((event) => String(event?.output?.approvalId || event?.output?.approval_id || '').trim())
    .filter(Boolean));
  const out = rows.filter((row) => {
    const id = String(row?.id || '').trim();
    const rowRunId = String(row?.runId || row?.run_id || '').trim();
    const rowStatus = String(row?.status || 'pending').trim().toLowerCase();
    if (!id || rowStatus !== 'pending') return false;
    return rowRunId ? rowRunId === runId : eventApprovalIds.has(id);
  });
  const seen = new Set(out.map((row) => String(row?.id || '').trim()).filter(Boolean));
  const finalized = new Set((Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : [])
    .map((id) => String(id || '').trim())
    .filter(Boolean));
  const canSynthesize = (status === 'running' || status === 'waiting_approval') &&
    (state.agenticApprovalsLoaded !== true || state.agenticApprovalsRefreshing === true);
  if (!canSynthesize) return out;
  for (const event of agenticRunEventList(run)) {
    if (!agenticEventRequiresApproval(event)) continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    const id = String(output.approvalId || output.approval_id || '').trim();
    if (!id || seen.has(id) || finalized.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      runId,
      status: 'pending',
      operation: output.operation || event.tool || 'approval',
      summary: `${output.operation || event.tool || 'approval'}: ${agenticSegmentDataText(event.input || output).slice(0, 240)}`,
      request: {
        tool: event.tool || '',
        input: event.input || {}
      }
    });
  }
  return out;
}

function renderAgenticOutputApprovalPanel(run, approvals) {
  const status = String(run?.status || '').trim().toLowerCase();
  const rows = agenticApprovalRowsForRun(run, approvals);
  if (status !== 'waiting_approval' && !rows.length) return '';
  return `
    <div class="agentic-output-approval-panel agentic-approval-banner" data-agentic-output-approval-panel>
      <span class="agentic-approval-status-dot" aria-hidden="true"></span>
      <div class="agentic-approval-banner-copy">
        <strong>승인이 필요합니다</strong>
        <span>${rows.length ? '계속하려면 아래 승인 요청을 검토하세요.' : '승인 세부 정보를 불러오는 중입니다.'}</span>
      </div>
      <span class="pill warning">${rows.length ? esc(rows.length) : '대기 중'}</span>
      ${rows.length ? `<div class="agentic-output-approval-list agentic-approval-list">${renderAgenticApprovalList(rows)}</div>` : ''}
    </div>
  `;
}

function renderAgenticWorkspaceScopeSummary() {
  const policy = state.agenticWorkspacePolicy && typeof state.agenticWorkspacePolicy === 'object' ? state.agenticWorkspacePolicy : {};
  const readRoots = Array.isArray(policy.readRoots) && policy.readRoots.length ? policy.readRoots.join(', ') : '.';
  const writeMode = String(policy.writeMode || 'ask');
  const executeMode = String(policy.executeMode || 'ask');
  return `
    <div class="agentic-workspace-meta" data-agentic-workspace-scope>
      <span title="${escAttr(readRoots)}">읽기 root: ${esc(readRoots)}</span>
      <span>쓰기: ${esc(writeMode)}</span>
      <span>실행: ${esc(executeMode)}</span>
    </div>
  `;
}

function agenticWorkspaceActionIcon(name) {
  if (name === 'vscode') {
    return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path><path d="m10 13-2 2 2 2"></path><path d="m14 17 2-2-2-2"></path></svg>';
  }
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5z"></path></svg>';
}

function renderAgenticWorkspaceActions(hasWorkspace) {
  const disabled = hasWorkspace ? '' : ' disabled';
  const pickerDisabled = state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 ? ' disabled' : '';
  const openDisabledReason = hasWorkspace ? '' : 'workspace를 먼저 선택하세요';
  return `
    <div class="agentic-workspace-actions" aria-label="workspace 동작">
      <button type="button" id="agenticWorkspacePickerBtn" class="agentic-workspace-picker-btn"${pickerDisabled}>${hasWorkspace ? 'workspace 변경' : 'workspace 선택'}</button>
      <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="explorer" title="${escAttr(openDisabledReason || '탐색기로 열기')}" aria-label="탐색기로 workspace 열기"${disabled}>${agenticWorkspaceActionIcon('explorer')}</button>
      <button type="button" class="secondary agentic-workspace-open-btn" data-agentic-workspace-action="vscode" title="${escAttr(openDisabledReason || 'VS Code로 열기')}" aria-label="VS Code로 workspace 열기"${disabled}>${agenticWorkspaceActionIcon('vscode')}</button>
    </div>
  `;
}

function agenticGitStatusLabel(status) {
  if (!state.agenticWorkspaceId) return 'workspace 없음';
  if (state.agenticGitBusy) return '새로고침 중';
  if (state.agenticGitError) return '오류';
  if (!status) return '불러오지 않음';
  if (status.isRepo === false) return 'Git 아님';
  if (status.clean) return '변경 없음';
  const counts = status.counts || {};
  return `${formatNumber(Number(counts.dirty || 0))}개 변경`;
}

function agenticGitStatusTone(status) {
  if (!state.agenticWorkspaceId) return 'warning';
  if (state.agenticGitError || status?.ok === false) return status?.code === 'git_repo_required' ? 'warning' : 'danger';
  if (state.agenticGitBusy) return 'neutral';
  return status?.clean ? 'good' : 'warning';
}

function agenticGitCountSummary(status) {
  const counts = status?.counts || {};
  return [
    `${formatNumber(Number(counts.staged || 0))} staged`,
    `${formatNumber(Number(counts.unstaged || 0))} unstaged`,
    `${formatNumber(Number(counts.untracked || 0))} untracked`
  ].join(' / ');
}

function renderAgenticGitScopeButtons(disabled) {
  const scopes = [
    ['unstaged', 'Worktree'],
    ['staged', 'Staged'],
    ['branch', 'Branch'],
    ['last_run', 'Last run']
  ];
  return scopes.map(([scope, label]) => `
    <button type="button" class="secondary slim-btn ${state.agenticGitScope === scope ? 'active' : ''}" data-agentic-git-scope="${escAttr(scope)}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>
  `).join('');
}

function renderAgenticGitFileRows(status) {
  const files = Array.isArray(status?.files) ? status.files.slice(0, 12) : [];
  if (!files.length) return '<p class="empty-note agentic-git-empty">No changed files.</p>';
  return `
    <div class="agentic-git-file-list">
      ${files.map((file) => {
        const filePath = String(file?.path || '');
        const selected = filePath && state.agenticGitDiffPath === filePath;
        const canStage = file.unstaged || file.untracked || !file.staged;
        const canUnstage = file.staged;
        const canRevert = file.unstaged && !file.untracked;
        return `
          <div class="agentic-git-file-row ${selected ? 'active' : ''}">
            <button type="button" class="agentic-git-file-path" data-agentic-git-file="${escAttr(filePath)}" title="${escAttr(filePath)}">
              <span>${esc(file.xy || '')}</span>
              <strong>${esc(filePath)}</strong>
            </button>
            <div class="agentic-git-file-actions">
              <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-path="${escAttr(filePath)}" ${canStage ? '' : 'disabled'}>+</button>
              <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-path="${escAttr(filePath)}" ${canUnstage ? '' : 'disabled'}>-</button>
              <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-path="${escAttr(filePath)}" ${canRevert ? '' : 'disabled'}>x</button>
            </div>
          </div>
        `;
      }).join('')}
      ${(Array.isArray(status?.files) ? status.files.length : 0) > files.length ? `<p class="empty-note agentic-git-more">+${esc(formatNumber(status.files.length - files.length))} more files</p>` : ''}
    </div>
  `;
}

function renderAgenticGitWorktrees() {
  const worktrees = Array.isArray(state.agenticGitWorktrees) ? state.agenticGitWorktrees : [];
  if (!worktrees.length) return '<p class="empty-note agentic-git-empty">No worktrees.</p>';
  return `
    <div class="agentic-git-worktree-list">
      ${worktrees.slice(0, 4).map((row) => {
        const targetPath = String(row?.path || '');
        const managed = /[\\/]agentic[\\/]worktrees[\\/]/i.test(targetPath);
        return `
          <div class="agentic-git-worktree-row">
            <span title="${escAttr(targetPath)}">${esc(row?.branch || row?.head || targetPath)}</span>
            <button type="button" class="secondary slim-btn danger" data-agentic-git-action="remove_worktree" data-agentic-git-target="${escAttr(targetPath)}" ${managed ? '' : 'disabled'}>Remove</button>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderAgenticGitPanel(hasWorkspace) {
  const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
  const disabled = !hasWorkspace || state.agenticGitBusy;
  const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
  const counts = status?.counts || {};
  return `
    <section class="agentic-git-panel compact" data-agentic-git-panel>
      <div class="agentic-section-head">
        <div>
          <p class="eyebrow">GIT</p>
          <h3>${esc(status?.branch || 'Repository')}</h3>
        </div>
        <span class="pill ${agenticGitStatusTone(status)}">${esc(agenticGitStatusLabel(status))}</span>
      </div>
      ${hasWorkspace ? `
        <div class="agentic-git-compact-meta">
          <span>${esc(status?.sha || 'no HEAD')}</span>
          <span>${esc(status?.upstream || 'no upstream')}</span>
        </div>
        <div class="agentic-git-counts" aria-label="Git change counts">
          <span><strong>${esc(formatNumber(Number(counts.staged || 0)))}</strong> staged</span>
          <span><strong>${esc(formatNumber(Number(counts.unstaged || 0)))}</strong> unstaged</span>
          <span><strong>${esc(formatNumber(Number(counts.untracked || 0)))}</strong> untracked</span>
        </div>
        <div class="agentic-git-toolbar compact">
          <button type="button" class="secondary slim-btn agentic-git-small-btn" data-agentic-git-refresh ${state.agenticGitBusy ? 'disabled' : ''}>Refresh</button>
          ${repoReady ? `<button type="button" class="secondary slim-btn agentic-git-small-btn" data-agentic-git-details ${disabled ? 'disabled' : ''}>Details</button>` : ''}
          ${status?.isRepo === false && status?.canInit !== false ? '<button type="button" class="secondary slim-btn danger agentic-git-small-btn" data-agentic-git-init>Init</button>' : ''}
        </div>
        ${state.agenticGitError ? `<p class="notice danger agentic-git-notice">${esc(state.agenticGitError)}</p>` : ''}
        ${!status ? '<p class="empty-note agentic-git-empty">Git status has not been loaded.</p>' : status?.isRepo === false || status?.ok === false ? `
          <p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git executable is not available.' : 'Not a Git repository.'}</p>
        ` : ''}
      ` : '<p class="empty-note agentic-git-empty">Select a workspace to inspect Git state.</p>'}
    </section>
  `;
}

function renderAgenticGitModal(hasWorkspace) {
  if (!state.agenticGitModalOpen) return '';
  const status = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
  const disabled = !hasWorkspace || state.agenticGitBusy;
  const repoReady = hasWorkspace && Boolean(status) && status?.isRepo !== false && status?.ok !== false;
  const diffText = repoReady && state.agenticGitDiff?.diff
    ? String(state.agenticGitDiff.diff || '').slice(0, 12000)
    : '';
  const diffNotice = repoReady
    ? state.agenticGitDiffPath
      ? `${state.agenticGitScope} diff for ${state.agenticGitDiffPath}`
      : `${state.agenticGitScope} diff`
    : 'Diff is available after Git repository detection.';
  return `
    <div class="agentic-git-modal-backdrop" data-agentic-git-modal-backdrop>
      <section class="agentic-git-modal" role="dialog" aria-modal="true" aria-label="Git management">
        <div class="agentic-git-modal-head">
          <div>
            <p class="eyebrow">GIT</p>
            <h3>${esc(status?.branch || 'Repository')}</h3>
            <span>${esc(agenticGitCountSummary(status))}</span>
          </div>
          <button type="button" class="secondary slim-btn" data-agentic-git-modal-close>Close</button>
        </div>
        ${hasWorkspace ? `
          <div class="agentic-git-meta">
            <span>${esc(status?.sha || 'no HEAD')}</span>
            <span>${esc(status?.upstream || 'no upstream')}</span>
            <span>${esc(agenticGitStatusLabel(status))}</span>
          </div>
        <div class="agentic-git-toolbar">
          <button type="button" class="secondary slim-btn" data-agentic-git-refresh ${state.agenticGitBusy ? 'disabled' : ''}>Refresh</button>
          ${status?.isRepo === false && status?.canInit !== false ? '<button type="button" class="secondary slim-btn danger" data-agentic-git-init>Init</button>' : ''}
        </div>
        ${state.agenticGitError ? `<p class="notice danger agentic-git-notice">${esc(state.agenticGitError)}</p>` : ''}
        ${!status ? '<p class="empty-note agentic-git-empty">Git status has not been loaded yet.</p>' : status?.isRepo === false || status?.ok === false ? `
          <p class="notice ${status?.code === 'git_unavailable' ? 'danger' : 'warning'} agentic-git-notice">${status?.code === 'git_unavailable' ? 'Git executable is not available on this system path.' : 'This workspace is not a Git repository. Initialization requires an explicit user command.'}</p>
        ` : `
          <div class="agentic-git-toolbar wrap">
            ${renderAgenticGitScopeButtons(disabled)}
          </div>
          <div class="agentic-git-actions">
            <button type="button" class="secondary slim-btn" data-agentic-git-action="stage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Stage all</button>
            <button type="button" class="secondary slim-btn" data-agentic-git-action="unstage" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Unstage all</button>
            <button type="button" class="secondary slim-btn danger" data-agentic-git-action="revert" data-agentic-git-all="true" ${disabled ? 'disabled' : ''}>Revert all</button>
            <button type="button" class="secondary slim-btn" data-agentic-git-action="push" ${disabled ? 'disabled' : ''}>Push</button>
            <button type="button" class="secondary slim-btn" data-agentic-git-action="create_pr" ${disabled ? 'disabled' : ''}>PR</button>
          </div>
          <div class="agentic-git-commit-row">
            <input id="agenticGitCommitMessage" type="text" value="${escAttr(state.agenticGitCommitMessage || '')}" placeholder="Commit message" ${disabled ? 'disabled' : ''} />
            <button type="button" class="secondary slim-btn" data-agentic-git-action="commit" ${disabled ? 'disabled' : ''}>Commit</button>
          </div>
          ${renderAgenticGitFileRows(status)}
          <div class="agentic-git-diff-head">
            <span>${esc(diffNotice)}</span>
            ${state.agenticGitDiffPath ? '<button type="button" class="secondary slim-btn" data-agentic-git-file="">All files</button>' : ''}
          </div>
          <pre class="agentic-git-diff">${esc(diffText || 'No diff for this scope.')}</pre>
          <div class="agentic-git-worktree-create">
            <input id="agenticGitWorktreeName" type="text" value="${escAttr(state.agenticGitWorktreeName || '')}" placeholder="Worktree name" ${disabled ? 'disabled' : ''} />
            <input id="agenticGitWorktreeBase" type="text" value="${escAttr(state.agenticGitWorktreeBase || '')}" placeholder="Base ref" ${disabled ? 'disabled' : ''} />
            <button type="button" class="secondary slim-btn" data-agentic-git-action="create_worktree" ${disabled ? 'disabled' : ''}>Add worktree</button>
          </div>
          ${renderAgenticGitWorktrees()}
        `}
      ` : '<p class="empty-note agentic-git-empty">Select a workspace to inspect Git state.</p>'}
      </section>
    </div>
  `;
}

async function refreshAgenticGit(options = {}) {
  if (!state.agenticWorkspaceId || typeof window.appApi?.getAgenticGitStatus !== 'function') {
    state.agenticGitStatus = null;
    state.agenticGitDiff = null;
    state.agenticGitWorktrees = [];
    state.agenticGitError = '';
    return;
  }
  const shouldRender = options.render !== false;
  state.agenticGitBusy = true;
  state.agenticGitError = '';
  if (shouldRender) renderAgenticView();
  try {
    const status = await window.appApi.getAgenticGitStatus({ workspaceId: state.agenticWorkspaceId });
    state.agenticGitStatus = status;
    if (status?.isRepo === false || status?.ok === false) {
      state.agenticGitDiff = null;
      state.agenticGitWorktrees = [];
      state.agenticGitDiffPath = '';
      state.agenticGitError = status?.code && status.code !== 'git_repo_required' ? String(status.code) : '';
      return;
    }
    if (typeof window.appApi?.getAgenticGitDiff === 'function') {
      state.agenticGitDiff = await window.appApi.getAgenticGitDiff({
        workspaceId: state.agenticWorkspaceId,
        scope: state.agenticGitScope || 'unstaged',
        path: state.agenticGitDiffPath || '',
        maxChars: 40000
      });
    }
    if (typeof window.appApi?.listAgenticGitWorktrees === 'function') {
      const worktrees = await window.appApi.listAgenticGitWorktrees({ workspaceId: state.agenticWorkspaceId });
      state.agenticGitWorktrees = Array.isArray(worktrees?.worktrees) ? worktrees.worktrees : [];
    }
  } catch (err) {
    state.agenticGitError = err?.message || String(err || 'git_refresh_failed');
  } finally {
    state.agenticGitBusy = false;
    if (shouldRender) renderAgenticView();
  }
}

async function runSelectedAgenticGitAction(button) {
  if (!button || !state.agenticWorkspaceId || state.agenticGitBusy) return;
  if (typeof window.appApi?.runAgenticGitAction !== 'function') {
    addAgenticWorkspaceOpenEvent('git_error', 'Git action API is not available.');
    return;
  }
  const action = String(button.getAttribute('data-agentic-git-action') || '').trim();
  if (!action) return;
  const pathValue = String(button.getAttribute('data-agentic-git-path') || '').trim();
  const targetPath = String(button.getAttribute('data-agentic-git-target') || '').trim();
  const all = button.getAttribute('data-agentic-git-all') === 'true';
  if ((action === 'revert' && all) && !window.confirm('Discard all tracked working-tree changes?')) return;
  if (action === 'remove_worktree' && !window.confirm('Remove this managed worktree?')) return;
  const payload: any = {
    workspaceId: state.agenticWorkspaceId,
    action,
    ...(pathValue ? { path: pathValue } : {}),
    ...(targetPath ? { targetPath } : {}),
    ...(all ? { all: true } : {})
  };
  if (action === 'commit') {
    payload.message = String(state.agenticGitCommitMessage || '').trim();
    if (!payload.message) {
      addAgenticWorkspaceOpenEvent('git_error', 'Commit message is required.');
      return;
    }
  }
  if (action === 'create_worktree') {
    payload.name = String(state.agenticGitWorktreeName || '').trim();
    payload.base = String(state.agenticGitWorktreeBase || '').trim() || 'HEAD';
  }
  state.agenticGitBusy = true;
  renderAgenticView();
  try {
    const out = await window.appApi.runAgenticGitAction(payload);
    if (out?.ok === false) throw new Error(out.error || out.stderr || out.code || 'git_action_failed');
    if (action === 'commit') state.agenticGitCommitMessage = '';
    if (action === 'create_worktree') {
      state.agenticGitWorktreeName = '';
      state.agenticGitWorktreeBase = '';
    }
    addAgenticWorkspaceOpenEvent('git_action', `${action}: ok`);
    await refreshAgenticGit({ render: false });
  } catch (err) {
    state.agenticGitError = err?.message || String(err || 'git_action_failed');
    addAgenticWorkspaceOpenEvent('git_error', state.agenticGitError);
  } finally {
    state.agenticGitBusy = false;
    renderAgenticView();
  }
}

async function initSelectedAgenticGitRepository() {
  if (!state.agenticWorkspaceId || state.agenticGitBusy) return;
  if (typeof window.appApi?.initAgenticGitRepository !== 'function') {
    addAgenticWorkspaceOpenEvent('git_error', 'Git init API is not available.');
    return;
  }
  state.agenticGitBusy = true;
  renderAgenticView();
  try {
    const out = await window.appApi.initAgenticGitRepository({
      workspaceId: state.agenticWorkspaceId
    });
    if (out?.canceled) return;
    if (out?.ok === false) throw new Error(out.error || out.stderr || 'git_init_failed');
    addAgenticWorkspaceOpenEvent('git_init', 'git init completed.');
    await refreshAgenticGit({ render: false });
  } catch (err) {
    state.agenticGitError = err?.message || String(err || 'git_init_failed');
    addAgenticWorkspaceOpenEvent('git_error', state.agenticGitError);
  } finally {
    state.agenticGitBusy = false;
    renderAgenticView();
  }
}


function renderAgenticTodoPanel() {
  const run = agenticTodoPanelRun();
  const progress = agenticCurrentActivity(run);
  const output = latestAgenticTodoOutput(run);
  const todos = agenticTodosFromOutput(output);
  const activeCount = todos.filter((todo) => String(todo.status || '') === 'in_progress').length;
  const pendingCount = todos.filter((todo) => String(todo.status || 'pending') === 'pending').length;
  const completedCount = todos.filter((todo) => String(todo.status || '') === 'completed').length;
  const completedWithEvidence = todos.filter((todo) => String(todo.status || '') === 'completed' && agenticTodoEvidenceText(todo)).length;
  const completedWithoutEvidence = todos.filter((todo) => String(todo.status || '') === 'completed' && !agenticTodoEvidenceText(todo)).length;
  const statusTone = activeCount || completedWithoutEvidence ? 'warning' : todos.length && completedCount === todos.length ? 'good' : 'neutral';
  const statusText = todos.length ? `${formatNumber(todos.length)}개` : '대기';
  const summary = todos.length
    ? [
        activeCount ? `${formatNumber(activeCount)}개 진행 중` : '',
        pendingCount ? `${formatNumber(pendingCount)}개 대기` : '',
        completedWithEvidence ? `${formatNumber(completedWithEvidence)}개 근거와 함께 완료` : '',
        completedWithoutEvidence ? `${formatNumber(completedWithoutEvidence)}개 근거 없이 완료` : ''
      ].filter(Boolean).join(' · ')
    : '아직 이 실행의 작업 목록이 없습니다.';
  return `
    <section class="agentic-todo-panel" data-agentic-todo-panel data-agentic-run-status="${escAttr(progress.status)}">
      <div class="agentic-todo-title-row agentic-current-activity" data-agentic-current-activity data-agentic-activity-source="${escAttr(progress.source)}">
        <h3>현재 활동</h3>
        <span class="pill ${escAttr(progress.tone)}" data-agentic-current-activity-label>${esc(progress.activityLabel)}</span>
      </div>
      <div class="agentic-todo-head">
        <div class="agentic-todo-title-row">
          <h3>작업 목록</h3>
          <span class="pill ${statusTone}">${esc(statusText)}</span>
        </div>
        <p class="agentic-todo-summary-line">${esc(summary)}</p>
      </div>
      ${todos.length ? renderAgenticTodoRows({ todos }, { compact: true }) : ''}
    </section>
  `;
}

function renderAgenticTodoPanelMount() {
  const mount = document.getElementById('agenticTodoPanelMount');
  if (mount) mount.innerHTML = renderAgenticTodoPanel();
  const progress = agenticCurrentActivity(agenticTodoPanelRun());
  const meta = document.querySelector('[data-agentic-context-meta="tasks"]');
  if (meta) {
    meta.textContent = progress.runLabel;
    meta.setAttribute('data-agentic-run-status', progress.status);
  }
}


function renderAgenticLiveThinkingHtml(run, isActive) {
  const thinking = agenticRunThinkingText(run);
  if (!thinking && !isActive) return '';
  const runId = agenticRunIdValue(run);
  return `
    <details class="message-think-details">
      <summary class="message-think-summary">
        <span class="message-think-title">Thinking</span>
        <span class="message-think-summary-spacer"></span>
        ${isActive ? '<span class="message-think-state">streaming</span>' : ''}
      </summary>
      <div class="message-think-body">
        <div class="message-think-toolbar">
          <span class="message-think-note">${isActive ? '스트리밍 중인 thinking 내용' : '모델이 생성한 thinking 내용'}</span>
        </div>
        <div class="message-think-markdown markdown-viewer" data-agentic-live-thinking="${isActive ? 'true' : 'false'}" data-agentic-live-thinking-run-id="${escAttr(runId)}">${esc(thinking)}</div>
      </div>
    </details>
  `;
}


function renderAgenticStepActivityItem(segment, run, isActive, options: any = {}) {
  const kind = agenticSegmentKind(segment);
  const runId = agenticRunIdValue(run);
  const tool = String(segment?.tool || '').trim();
  const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
  const streamName = String(output.stream || '').trim();
  const consoleStream = kind === 'tool_stream' && ['stdout', 'stderr', 'stdin'].includes(streamName) && ['terminal', 'process', 'execute_code'].includes(tool);
  const liveSegment = isActive && options.liveActivityId === segment?.id;
  const title = agenticSegmentTitle(segment);
  const summary = agenticSegmentSummary(segment);
  const inputValue = kind === 'command' ? segment?.input : null;
  const outputValue = kind === 'model_status' || kind === 'tool_result'
    ? segment?.output
    : kind === 'tool_stream'
      ? String(output.text || segment?.text || '')
      : null;
  const todoRows = kind === 'tool_result' ? renderAgenticTodoRows(segment?.output) : '';
  const streamTone = streamName === 'stderr' ? 'warning' : '';
  const statusTone = kind === 'tool_result'
    ? (segment?.status === 'failed' ? 'danger' : 'good')
    : kind === 'tool_stream'
      ? streamTone
      : kind === 'command' && liveSegment
        ? 'warning'
        : '';
  const pillText = kind === 'model_status'
    ? 'llm'
    : kind === 'command'
      ? (liveSegment ? 'running' : (tool || 'tool'))
      : kind === 'tool_stream'
        ? (liveSegment ? 'streaming' : (streamName || 'stream'))
        : String(segment?.status || 'completed');
  const attrs = `data-agentic-segment-id="${escAttr(segment?.id)}" data-agentic-segment-kind="${escAttr(kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''} data-agentic-segment-run-id="${escAttr(runId)}"`;
  const classes = [
    'agentic-step-activity-item',
    `agentic-step-activity-${kind.replace(/_/g, '-')}`,
    consoleStream ? 'agentic-segment-console' : ''
  ].filter(Boolean).join(' ');
  const renderDetailsNow = options.groupOpen === true;
  const inputHtml = renderAgenticLazyCodeBlock(inputValue, agenticLazyCodeKey(runId, segment?.id, 'input'), { renderNow: renderDetailsNow });
  const outputHtml = renderAgenticLazyCodeBlock(outputValue, agenticLazyCodeKey(runId, segment?.id, 'output'), { renderNow: renderDetailsNow });
  return `
    <article class="${escAttr(classes)}" ${attrs}>
      <div class="agentic-step-activity-item-head">
        <span class="agentic-segment-summary-copy">
          <span class="agentic-segment-title">${esc(title)}</span>
          ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
        </span>
        <span class="pill ${escAttr(statusTone)}">${esc(pillText)}</span>
      </div>
      ${todoRows}
      ${inputHtml}
      ${outputHtml}
    </article>
  `;
}

function renderAgenticStepActivityGroup(segments, run, isActive, options: any = {}) {
  const rows = Array.isArray(segments) ? segments : [];
  if (!rows.length) return '';
  const step = Number(rows[0]?.step || 0) || 0;
  const title = `Step ${step || ''} activity`;
  const summary = agenticStepActivitySummary(rows);
  const liveActivity = rows.some((segment) => String(segment?.id || '') === String(options.liveActivityId || ''));
  const tone = agenticStepActivityTone(rows, liveActivity);
  const attrs = `data-agentic-step-activity="${escAttr(step || '0')}"${liveActivity ? ' data-agentic-segment-live="true"' : ''}`;
  return `
    <section class="agentic-transcript-segment agentic-step-activity-group" ${attrs}>
      <details class="agentic-segment-details agentic-step-activity-details">
        <summary class="agentic-segment-summary">
          <span class="agentic-segment-summary-row">
            <span class="agentic-segment-summary-copy">
              <span class="agentic-segment-title">${esc(title)}</span>
              ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
            </span>
            <span class="pill ${escAttr(tone)}">${esc(`${rows.length} event${rows.length === 1 ? '' : 's'}`)}</span>
          </span>
        </summary>
        <div class="agentic-step-activity-list">
          ${rows.map((segment) => renderAgenticStepActivityItem(segment, run, isActive, {
            ...options,
            groupOpen: false
          })).join('')}
        </div>
      </details>
    </section>
  `;
}

function renderAgenticErrorGroup(segments, run) {
  const rows = (Array.isArray(segments) ? segments : [])
    .filter((segment) => agenticSegmentKind(segment) === 'error');
  if (!rows.length) return '';
  const runId = agenticRunIdValue(run);
  const key = agenticErrorGroupKey(rows[0]);
  const step = Number(rows[0]?.step || 0) || 0;
  const title = step > 0 ? `Step ${step} 오류` : '실행 오류';
  const summary = agenticInlineSummary(rows[0]?.text || '', 180);
  return `
    <article
      class="agentic-transcript-segment agentic-segment-error agentic-error-group"
      data-agentic-segment-id="${escAttr(rows[0]?.id || `${runId}-${key}`)}"
      data-agentic-segment-kind="error"
      data-agentic-error-group="${escAttr(key)}"
      data-agentic-error-count="${escAttr(rows.length)}"
    >
      <details class="agentic-segment-details agentic-error-group-details">
        <summary class="agentic-segment-summary">
          <span class="agentic-segment-summary-row">
            <span class="agentic-segment-summary-copy">
              <span class="agentic-segment-title">${esc(title)}</span>
              ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
            </span>
            <span class="pill danger">${esc(`${rows.length}건`)}</span>
          </span>
        </summary>
        <div class="agentic-error-group-list">
          ${rows.map((segment, index) => {
            const status = agenticErrorStatus(segment);
            const statusTone = status === 'retrying' ? 'warning' : 'danger';
            const detailHtml = renderAgenticLazyCodeBlock(
              segment?.text || '',
              agenticLazyCodeKey(runId, segment?.id, 'error')
            );
            return `
              <section class="agentic-error-group-item" data-agentic-error-item="${escAttr(index + 1)}">
                <div class="agentic-error-group-item-head">
                  <span>오류 ${esc(index + 1)}</span>
                  <span class="pill ${escAttr(statusTone)}">${esc(status)}</span>
                </div>
                ${detailHtml}
              </section>
            `;
          }).join('')}
        </div>
      </details>
    </article>
  `;
}

function renderAgenticTranscriptSegment(segment, run, isActive, options: any = {}) {
  const kind = agenticSegmentKind(segment) || 'assistant_text';
  const runId = agenticRunIdValue(run);
  const step = Number(segment?.step || 0) || 0;
  const tool = String(segment?.tool || '').trim();
  const output = segment.output && typeof segment.output === 'object' ? segment.output : {};
  const streamName = String(output.stream || '').trim();
  const consoleStream = kind === 'tool_stream' && ['stdout', 'stderr', 'stdin'].includes(streamName) && ['terminal', 'process', 'execute_code'].includes(tool);
  const liveSegment = options.liveOutput === true ||
    options.liveThinking === true ||
    (isActive && ['running', 'streaming'].includes(String(segment?.status || '').trim()));
  const title = agenticSegmentTitle(segment);
  const attrs = `data-agentic-segment-id="${escAttr(segment.id)}" data-agentic-segment-kind="${escAttr(segment.kind)}"${liveSegment ? ' data-agentic-segment-live="true"' : ''}`;
  if (kind === 'step_header') {
    return `
      <div class="agentic-transcript-segment agentic-segment-step-header" ${attrs}>
        <span>${esc(segment.text || title)}</span>
      </div>
    `;
  }
  if (kind === 'reasoning') {
    const streaming = options.liveThinking === true;
    return `
      <article class="agentic-transcript-segment agentic-segment-reasoning" ${attrs}>
        <details class="message-think-details">
          <summary class="message-think-summary">
            <span class="message-think-title">${esc(title)}</span>
            <span class="message-think-summary-spacer"></span>
            ${streaming ? '<span class="message-think-state">streaming</span>' : ''}
          </summary>
          <div class="message-think-body">
            <div class="message-think-toolbar">
              <span class="message-think-note">step-scoped reasoning</span>
            </div>
            <div class="message-think-markdown markdown-viewer" data-agentic-live-thinking="${streaming ? 'true' : 'false'}" data-agentic-segment-markdown="reasoning" data-agentic-live-thinking-run-id="${escAttr(runId)}" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}">${esc(segment.text || '')}</div>
          </div>
        </details>
      </article>
    `;
  }
  if (kind === 'command') {
    const summary = agenticToolInputSummary(segment.tool, segment.input);
    const inputHtml = renderAgenticLazyCodeBlock(segment.input, agenticLazyCodeKey(runId, segment.id, 'input'));
    return `
      <article class="agentic-transcript-segment agentic-segment-command" ${attrs}>
        <details class="agentic-segment-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill ${isActive ? 'warning' : ''}">${esc(isActive && segment.status === 'running' ? 'running' : (segment.tool || 'tool'))}</span>
            </span>
          </summary>
          ${inputHtml}
        </details>
      </article>
    `;
  }
  if (kind === 'model_status') {
    const summary = segment.text || agenticModelStepSummary(segment.output);
    const outputHtml = renderAgenticLazyCodeBlock(segment.output, agenticLazyCodeKey(runId, segment.id, 'output'));
    return `
      <article class="agentic-transcript-segment agentic-segment-model" ${attrs}>
        <details class="agentic-segment-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill">llm</span>
            </span>
          </summary>
          ${outputHtml}
        </details>
      </article>
    `;
  }
  if (kind === 'tool_result') {
    const summary = agenticToolResultSummary(segment.tool, segment.output);
    const todoRows = renderAgenticTodoRows(segment.output);
    const outputHtml = renderAgenticLazyCodeBlock(segment.output, agenticLazyCodeKey(runId, segment.id, 'output'));
    return `
      <article class="agentic-transcript-segment agentic-segment-result" ${attrs}>
        <details class="agentic-segment-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${summary ? `<span class="agentic-segment-subtitle">${esc(summary)}</span>` : ''}
              </span>
              <span class="pill ${segment.status === 'failed' ? 'danger' : 'good'}">${esc(segment.status || 'completed')}</span>
            </span>
          </summary>
          ${todoRows}
          ${outputHtml}
        </details>
      </article>
    `;
  }
  if (kind === 'tool_stream') {
    const streamTone = streamName === 'stderr' ? 'warning' : '';
    const outputValue = String(output.text || segment.text || '');
    const outputHtml = renderAgenticLazyCodeBlock(outputValue, agenticLazyCodeKey(runId, segment.id, 'output'));
    return `
      <article class="agentic-transcript-segment agentic-segment-result ${consoleStream ? 'agentic-segment-console' : ''}" ${attrs}>
        <details class="agentic-segment-details">
          <summary class="agentic-segment-summary">
            <span class="agentic-segment-summary-row">
              <span class="agentic-segment-summary-copy">
                <span class="agentic-segment-title">${esc(title)}</span>
                ${streamName ? `<span class="agentic-segment-subtitle">${esc(streamName)}</span>` : ''}
              </span>
              <span class="pill ${streamTone}">${esc(isActive ? 'streaming' : (streamName || 'stream'))}</span>
            </span>
          </summary>
          ${outputHtml}
        </details>
      </article>
    `;
  }
  if (kind === 'approval') {
    return `
      <article class="agentic-transcript-segment agentic-segment-approval" ${attrs}>
        <div class="agentic-segment-head">
          <span class="agentic-segment-title">${esc(title)}</span>
          <span class="pill warning">waiting</span>
        </div>
        <p>Approval is required before this command can continue.</p>
      </article>
    `;
  }
  if (kind === 'recovery' || kind === 'context_compression') {
    const compression = kind === 'context_compression';
    const compressionPhase = String(segment?.output?.phase || '').trim();
    const pillTone = compression && compressionPhase === 'failed'
      ? 'danger'
      : compression && compressionPhase === 'completed'
        ? 'good'
        : 'warning';
    return `
      <article class="agentic-transcript-segment agentic-segment-${escAttr(compression ? 'recovery' : kind)}" ${attrs}>
        <div class="agentic-segment-head">
          <span class="agentic-segment-title">${esc(title)}</span>
          <span class="pill ${pillTone}">${esc(compressionPhase || segment.status || kind)}</span>
        </div>
        <div class="agentic-segment-text">${esc(segment.text || '')}</div>
      </article>
    `;
  }
  return `<article class="agentic-transcript-segment agentic-segment-text" ${attrs}><div class="agentic-live-output markdown-viewer" data-agentic-segment-markdown="assistant" data-agentic-segment-run-id="${escAttr(runId)}" data-agentic-segment-id="${escAttr(segment.id)}" ${options.liveOutput ? 'data-agentic-live-output="true"' : ''}>${esc(normalizeAgenticAssistantDisplayText(segment.text || '', { preserveTrailingInlineSpace: options.liveOutput === true }))}</div></article>`;
}

function renderAgenticTranscriptSegmentsFromRows(segments, run, isActive) {
  const lastSegment = [...segments].reverse().find((segment) => String(segment.kind || '').trim()) || null;
  const liveReasoning = String(lastSegment?.kind || '') === 'reasoning' ? lastSegment : null;
  const liveOutput = String(lastSegment?.kind || '') === 'assistant_text' ? lastSegment : null;
  const liveActivity = agenticIsStepActivitySegment(lastSegment) ? lastSegment : null;
  const rows = Array.isArray(segments) ? segments : [];
  const errorGroups = agenticErrorGroups(rows);
  const renderedErrorGroups = new Set();
  const html = [];
  for (let index = 0; index < rows.length; index += 1) {
    const segment = rows[index];
    if (agenticSegmentKind(segment) === 'error') {
      const key = agenticErrorGroupKey(segment);
      if (!renderedErrorGroups.has(key)) {
        renderedErrorGroups.add(key);
        html.push(renderAgenticErrorGroup(errorGroups.get(key) || [segment], run));
      }
      continue;
    }
    if (agenticIsStepActivitySegment(segment)) {
      const step = Number(segment?.step || 0) || 0;
      const activityRows = [];
      while (index < rows.length && agenticIsStepActivitySegment(rows[index]) && (Number(rows[index]?.step || 0) || 0) === step) {
        activityRows.push(rows[index]);
        index += 1;
      }
      index -= 1;
      html.push(renderAgenticStepActivityGroup(activityRows, run, isActive, {
        liveActivityId: isActive ? liveActivity?.id : ''
      }));
      continue;
    }
    html.push(renderAgenticTranscriptSegment(segment, run, isActive, {
      liveOutput: isActive && liveOutput?.id === segment.id,
      liveThinking: isActive && liveReasoning?.id === segment.id
    }));
  }
  return html.join('');
}

function renderAgenticTranscriptSegments(run, isActive) {
  return renderAgenticTranscriptSegmentsFromRows(agenticRunTranscriptSegments(run, { active: isActive }), run, isActive);
}

function unmountAgenticLiveThinkingMarkdownHosts(root) {
  if (!root || typeof window.ChatMarkdownViewer?.unmountMarkdown !== 'function') return;
  root.querySelectorAll('[data-agentic-live-thinking], [data-agentic-segment-markdown]').forEach((host) => {
    window.ChatMarkdownViewer.unmountMarkdown(host);
  });
}

function renderAgenticThinkingMarkdownHost(host, thinking) {
  if (!host) return false;
  const rawContent = String(thinking || '');
  const segmentKind = String(host.dataset.agenticSegmentMarkdown || (host.dataset.agenticLiveThinking ? 'thinking' : 'segment')).trim() || 'segment';
  const content = segmentKind === 'assistant'
    ? normalizeAgenticAssistantDisplayText(rawContent)
    : rawContent;
  if (window.ChatMarkdownViewer?.renderMarkdown) {
    const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || 'live').trim() || 'live';
    const segmentId = String(host.dataset.agenticSegmentId || '').trim();
    window.ChatMarkdownViewer.renderMarkdown(host, {
      content,
      emptyText: '',
      messageKey: `agentic-${segmentKind}-${runId}${segmentId ? `-${segmentId}` : ''}`
    });
    return true;
  }
  host.textContent = content;
  return false;
}

function renderAgenticLiveThinkingMarkdownHosts(root) {
  if (!root) return;
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const segmentCacheByRunId = new Map();
  root.querySelectorAll('[data-agentic-live-thinking], [data-agentic-segment-markdown]').forEach((host) => {
    const runId = String(host.dataset.agenticSegmentRunId || host.dataset.agenticLiveThinkingRunId || '').trim();
    const run = runs.find((row) => agenticRunIdValue(row) === runId) || activeAgenticRun();
    const resolvedRunId = agenticRunIdValue(run, runId || 'active');
    if (!segmentCacheByRunId.has(resolvedRunId)) {
      segmentCacheByRunId.set(resolvedRunId, agenticRunTranscriptSegments(run, { active: isAgenticRunLive(run) }));
    }
    const segments = segmentCacheByRunId.get(resolvedRunId) || [];
    const segmentId = String(host.dataset.agenticSegmentId || '').trim();
    const segment = segmentId ? segments.find((row) => String(row.id || '') === segmentId) : null;
    const fallback = host.dataset.agenticLiveThinking != null ? agenticRunThinkingText(run) : String(host.textContent || '');
    const content = segment ? String(segment.text || '') : fallback;
    const displayContent = String(host.dataset.agenticSegmentMarkdown || '') === 'assistant'
      ? normalizeAgenticAssistantDisplayText(content, { preserveTrailingInlineSpace: host.dataset.agenticLiveOutput === 'true' })
      : content;
    const livePlain = isAgenticRunLive(run) && (
      host.dataset.agenticLiveOutput === 'true' ||
      host.dataset.agenticLiveThinking === 'true'
    );
    if (livePlain) {
      if (window.ChatMarkdownViewer?.unmountMarkdown) {
        window.ChatMarkdownViewer.unmountMarkdown(host);
      }
      host.dataset.agenticLivePlain = 'true';
      if (String(host.textContent || '') !== displayContent) host.textContent = displayContent;
      return;
    }
    renderAgenticThinkingMarkdownHost(host, displayContent);
  });
}

function findAgenticLiveThinkingHost(box, run) {
  if (!box) return null;
  const latest = agenticLatestReasoningSegment(run);
  if (!latest) return box.querySelector('[data-agentic-live-thinking="true"]');
  return [...box.querySelectorAll('[data-agentic-segment-markdown="reasoning"]')]
    .find((host) => String(host.dataset.agenticSegmentId || '') === String(latest.id || '') && String(host.dataset.agenticLiveThinking || '') === 'true') || null;
}

function renderAgenticConversationRun(run, activeRunId) {
  const runId = agenticRunIdValue(run, 'pending');
  const prompt = String(run?.prompt || run?.task || '').trim();
  const status = String(run?.status || '').trim().toLowerCase();
  const time = run?.startedAt || run?.createdAt;
  const isActive = runId === activeRunId && (isAgenticRunLive(run) || status === 'waiting_approval');
  const segments = agenticRunTranscriptSegments(run, { active: isActive });
  const approvalHtml = runId === activeRunId ? renderAgenticOutputApprovalPanel(run, state.agenticApprovals) : '';
  return `
    ${prompt ? `
      <article class="message user" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="user">
        <span class="message-meta"><span class="message-role">사용자</span><span>${esc(formatTime(time))}</span></span>
        <div class="message-body">${esc(prompt)}</div>
      </article>
    ` : ''}
    <article class="message assistant" data-agentic-run-message-id="${escAttr(runId)}" data-agentic-run-message-role="assistant" ${isActive ? `data-agentic-live-run-id="${escAttr(runId)}"` : ''}>
      <span class="message-meta">
        <span class="message-role">모델</span>
        <span>${esc(formatTime(run?.updatedAt || run?.completedAt || time))}</span>
        ${isActive ? '<span class="message-streaming">스트리밍</span>' : ''}
      </span>
      <div class="message-body">
        ${isActive && !segments.length ? '<p class="empty-note agentic-live-placeholder" data-agentic-live-placeholder>출력을 기다리는 중입니다...</p>' : ''}
        <div class="agentic-transcript" data-agentic-transcript-run-id="${escAttr(runId)}">
          ${renderAgenticTranscriptSegmentsFromRows(segments, run, isActive)}
        </div>
        ${approvalHtml}
      </div>
    </article>
  `;
}

function agenticRunMessageNodes(box, runId) {
  const id = String(runId || '').trim();
  if (!box || !id) return [];
  return [...box.querySelectorAll('[data-agentic-run-message-id]')]
    .filter((node) => String(node.dataset.agenticRunMessageId || '') === id);
}

function renderAgenticRunMessagesInPlace(box, run, activeRun = activeAgenticRun()) {
  if (!box || !run) return false;
  const runId = agenticRunIdValue(run);
  if (!runId) return false;
  const scrollEl = agenticOutputScrollElement(box);
  const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
  const previousScrollTop = Number.isFinite(Number(scrollEl?.scrollTop))
    ? Number(scrollEl.scrollTop)
    : Number(state.agenticScrollTop || 0);
  const currentNodes = agenticRunMessageNodes(box, runId);
  const template = document.createElement('template');
  template.innerHTML = renderAgenticConversationRun(run, agenticRunIdValue(activeRun, 'pending')).trim();
  const nextNodes = [...template.content.children];
  if (!nextNodes.length) return false;
  currentNodes.forEach((node) => unmountAgenticLiveThinkingMarkdownHosts(node));
  const fragment = template.content;
  if (currentNodes.length) {
    currentNodes[0].before(fragment);
    currentNodes.forEach((node) => node.remove());
  } else {
    box.querySelectorAll(':scope > .empty-note').forEach((node) => node.remove());
    box.appendChild(fragment);
  }
  nextNodes.forEach((node) => renderAgenticLiveThinkingMarkdownHosts(node));
  renderAgenticTodoPanelMount();
  restoreAgenticOutputAfterMutation(scrollEl, {
    shouldStickToBottom,
    previousScrollTop,
    frameCount: 8
  });
  agenticRunPartialRenderCount += 1;
  return true;
}

function renderAgenticRunMessagesFromState(runId = '') {
  const id = String(runId || state.agenticRunId || state.agenticSelectedRunId || '').trim();
  if (!id) return false;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
    .find((row) => agenticRunIdValue(row) === id);
  const box = document.getElementById('agenticMessages');
  return renderAgenticRunMessagesInPlace(box, run, activeAgenticRun());
}

function renderAgenticLiveMessages(box, activeRun) {
  const activeRunId = agenticRunIdValue(activeRun, 'pending');
  const rows = agenticConversationRuns();
  resetAgenticLazyCodeRegistry();
  unmountAgenticLiveThinkingMarkdownHosts(box);
  box.innerHTML = rows.length
    ? rows.map((run) => renderAgenticConversationRun(run, activeRunId)).join('')
    : '<p class="empty-note">workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.</p>';
  renderAgenticLiveThinkingMarkdownHosts(box);
}

function unmountAgenticMessages() {
  agenticOutputMutationObserver?.disconnect();
  agenticOutputMutationObserver = null;
  const box = document.getElementById('agenticMessages');
  if (!box) return;
  unmountAgenticLiveThinkingMarkdownHosts(box);
  if (typeof window.ChatMarkdownViewer?.unmountConversation === 'function') {
    window.ChatMarkdownViewer.unmountConversation(box);
  }
}

function renderAgenticMessages() {
  const box = document.getElementById('agenticMessages');
  if (!box) return;
  if (agenticLivePostMutationFrame) {
    window.cancelAnimationFrame(agenticLivePostMutationFrame);
    agenticLivePostMutationFrame = 0;
  }
  const scrollEl = agenticOutputScrollElement(box);
  const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
  const previousScrollTop = Number.isFinite(Number(state.agenticScrollTop))
    ? Number(state.agenticScrollTop)
    : Number(scrollEl?.scrollTop || 0);
  agenticMessagesFullRenderCount += 1;
  const run = activeAgenticRun();
  const rows = agenticConversationRuns();
  const messages = rows.flatMap(agenticRunMessages);
  if (rows.length || shouldRenderAgenticManualMessages(run)) {
    if (typeof window.ChatMarkdownViewer?.unmountConversation === 'function') {
      window.ChatMarkdownViewer.unmountConversation(box);
    }
    renderAgenticLiveMessages(box, run);
  } else if (window.ChatMarkdownViewer?.renderConversation) {
    window.ChatMarkdownViewer.renderConversation(box, {
      messages,
      emptyText: 'workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.'
    });
  } else {
    box.innerHTML = messages.length
      ? messages.map((message) => {
          const role = message.role === 'user' ? 'user' : 'assistant';
          const roleName = role === 'user' ? '사용자' : '모델';
          const streaming = message.streaming ? '<span class="message-streaming">스트리밍</span>' : '';
          return `
            <article class="message ${role}">
              <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(message.created_at))}</span>${streaming}</span>
              <div class="message-body">${esc(message.content || '')}</div>
            </article>
          `;
        }).join('')
      : '<p class="empty-note">workspace를 선택하고 작업을 입력한 뒤 agent를 실행하세요.</p>';
  }
  const hasStreamingMessage = messages.some((message) => message.streaming);
  restoreAgenticOutputAfterMutation(scrollEl, {
    shouldStickToBottom,
    previousScrollTop,
    frameCount: hasStreamingMessage ? 8 : 2
  });
  const find = conversationFindState('agentic');
  if (find.open && String(find.query || '').trim()) {
    afterConversationRender(() => syncConversationFindHighlights('agentic', { scroll: false }), hasStreamingMessage ? 8 : 2);
  }
  renderAgenticTodoPanelMount();
}

function agenticOutputScrollElement(box = null) {
  return box || document.getElementById('agenticMessages') || document.querySelector('#view-agentic .agentic-message-stage');
}

function markAgenticProgrammaticScroll(el, targetTop) {
  const token = state.agenticProgrammaticScrollToken + 1;
  state.agenticProgrammaticScrollToken = token;
  state.agenticProgrammaticScroll = true;
  state.agenticProgrammaticScrollUntil = Number(performance?.now?.() || Date.now()) + 600;
  state.agenticProgrammaticScrollTargetTop = Math.max(0, Number(targetTop || 0));
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (state.agenticProgrammaticScrollToken !== token) return;
      state.agenticProgrammaticScroll = false;
      state.agenticProgrammaticScrollUntil = 0;
      state.agenticProgrammaticScrollTargetTop = 0;
    });
  });
}

function isAgenticProgrammaticScroll(el) {
  if (!state.agenticProgrammaticScroll || !el) return false;
  const now = Number(performance?.now?.() || Date.now());
  if (now > Number(state.agenticProgrammaticScrollUntil || 0)) return false;
  return Math.abs(Number(el.scrollTop || 0) - Number(state.agenticProgrammaticScrollTargetTop || 0)) <= 6;
}

function markAgenticUserScrollIntent(durationMs = 1200) {
  state.agenticUserScrollIntentUntil = Number(performance?.now?.() || Date.now()) + Math.max(100, Number(durationMs || 1200));
}

function hasAgenticUserScrollIntent() {
  const now = Number(performance?.now?.() || Date.now());
  return now <= Number(state.agenticUserScrollIntentUntil || 0);
}

function syncAgenticOutputScrollAfterRender(el, pinned) {
  if (!el) return;
  state.agenticPinnedToBottom = Boolean(pinned) || shouldKeepScrollAtBottom(el, 24);
  state.agenticScrollTop = Number(el.scrollTop || 0);
  syncAgenticJumpToLatestButton();
}

function pinAgenticOutputToBottom(el) {
  if (!el) return;
  const maxTop = scrollMaxTop(el);
  markAgenticProgrammaticScroll(el, maxTop);
  scrollScrollableToBottom(el);
  restoreScrollablePosition(el, maxTop);
  syncAgenticOutputScrollAfterRender(el, true);
}

function scrollAgenticOutputToBottom(box = null) {
  const scrollEl = agenticOutputScrollElement(box);
  if (!scrollEl) return;
  state.agenticScrollRestoreToken += 1;
  pinAgenticOutputToBottom(scrollEl);
}

function syncAgenticJumpToLatestButton() {
  const button = document.getElementById('agenticJumpToLatestBtn');
  if (!button) return;
  const pinned = Boolean(state.agenticPinnedToBottom);
  button.hidden = pinned;
  button.classList.toggle('hidden', pinned);
}

function resetAgenticOutputScrollState() {
  state.agenticPinnedToBottom = true;
  state.agenticScrollTop = 0;
  state.agenticScrollRestoreToken += 1;
  state.agenticUserScrollToken += 1;
  state.agenticUserScrollIntentUntil = 0;
  state.agenticProgrammaticScrollToken += 1;
  state.agenticProgrammaticScroll = false;
  state.agenticProgrammaticScrollUntil = 0;
  state.agenticProgrammaticScrollTargetTop = 0;
  syncAgenticJumpToLatestButton();
}

function rememberAgenticOutputScroll(scrollEl) {
  if (!scrollEl) return;
  const programmatic = isAgenticProgrammaticScroll(scrollEl);
  const explicitUserScroll = !programmatic && hasAgenticUserScrollIntent();
  if (explicitUserScroll) {
    state.agenticScrollRestoreToken += 1;
    state.agenticUserScrollToken += 1;
  }
  state.agenticScrollTop = Number(scrollEl.scrollTop || 0);
  if (programmatic || explicitUserScroll) {
    state.agenticPinnedToBottom = shouldKeepScrollAtBottom(scrollEl, 24);
  } else if (state.agenticPinnedToBottom) {
    scheduleAgenticLivePostMutation();
  }
  syncAgenticJumpToLatestButton();
}

function restoreAgenticOutputAfterMutation(scrollEl, options = {}) {
  if (!scrollEl) return;
  const shouldStickToBottom = Boolean(options.shouldStickToBottom);
  const previousScrollTop = Number(options.previousScrollTop || 0);
  const scheduledUserScrollToken = state.agenticUserScrollToken;
  const frameCount = Math.max(1, Math.min(12, Number(options.frameCount || 2)));
  const restoreToken = state.agenticScrollRestoreToken + 1;
  state.agenticScrollRestoreToken = restoreToken;
  if (shouldStickToBottom && state.agenticUserScrollToken === scheduledUserScrollToken) {
    pinAgenticOutputToBottom(scrollEl);
  }
  afterConversationRender(() => {
    if (state.agenticScrollRestoreToken !== restoreToken) return;
    const target = agenticOutputScrollElement(document.getElementById('agenticMessages')) || scrollEl;
    if (shouldStickToBottom) {
      const userMovedAfterSchedule = state.agenticUserScrollToken !== scheduledUserScrollToken;
      if (userMovedAfterSchedule) {
        state.agenticScrollRestoreToken += 1;
        syncAgenticOutputScrollAfterRender(target, false);
        return;
      }
      pinAgenticOutputToBottom(target);
    } else {
      markAgenticProgrammaticScroll(target, Math.max(0, Math.min(previousScrollTop, scrollMaxTop(target))));
      restoreScrollablePosition(target, previousScrollTop);
      syncAgenticOutputScrollAfterRender(target, false);
    }
  }, frameCount);
}

function bindAgenticOutputScroll() {
  agenticOutputMutationObserver?.disconnect();
  agenticOutputMutationObserver = null;
  const scrollEl = agenticOutputScrollElement(document.getElementById('agenticMessages'));
  if (!scrollEl) return;
  if (scrollEl.dataset.agenticScrollBound !== 'true') {
    scrollEl.dataset.agenticScrollBound = 'true';
    scrollEl.addEventListener('wheel', () => markAgenticUserScrollIntent(), { passive: true });
    scrollEl.addEventListener('touchstart', () => markAgenticUserScrollIntent(), { passive: true });
    scrollEl.addEventListener('touchmove', () => markAgenticUserScrollIntent(), { passive: true });
    scrollEl.addEventListener('pointerdown', (event) => {
      const rect = scrollEl.getBoundingClientRect();
      const scrollbarWidth = Math.max(0, Number(scrollEl.offsetWidth || 0) - Number(scrollEl.clientWidth || 0));
      const scrollbarHitWidth = Math.max(14, scrollbarWidth + 2);
      const onScrollbar = elementHasVerticalScroll(scrollEl) && Number(event.clientX || 0) >= rect.right - scrollbarHitWidth;
      if (onScrollbar || event.pointerType === 'touch' || Number(event.button) === 1) {
        markAgenticUserScrollIntent(1800);
      }
    }, { passive: true });
    scrollEl.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(String(event.key || ''))) {
        markAgenticUserScrollIntent();
      }
    });
    scrollEl.addEventListener('scroll', () => rememberAgenticOutputScroll(scrollEl), { passive: true });
  }
  const jumpButton = document.getElementById('agenticJumpToLatestBtn');
  jumpButton?.addEventListener('click', () => scrollAgenticOutputToBottom(scrollEl));
  if (typeof MutationObserver !== 'undefined') {
    agenticOutputMutationObserver = new MutationObserver(() => {
      if (!state.agenticPinnedToBottom) return;
      pinAgenticOutputToBottom(scrollEl);
      scheduleAgenticLivePostMutation();
    });
    agenticOutputMutationObserver.observe(scrollEl, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }
  if (state.agenticPinnedToBottom) scheduleAgenticLivePostMutation();
  syncAgenticJumpToLatestButton();
}

function prepareAgenticLivePlainHost(host) {
  if (!host || host.dataset.agenticLivePlain === 'true') return;
  const currentText = String(host.textContent || '');
  if (window.ChatMarkdownViewer?.unmountMarkdown) {
    window.ChatMarkdownViewer.unmountMarkdown(host);
  }
  host.textContent = currentText;
  host.dataset.agenticLivePlain = 'true';
}

function agenticLiveTextNode(host) {
  if (!host) return null;
  const onlyChild = host.childNodes?.length === 1 ? host.firstChild : null;
  if (onlyChild && onlyChild.nodeType === 3 && typeof onlyChild.appendData === 'function') return onlyChild;
  const currentText = String(host.textContent || '');
  host.textContent = '';
  const textNode = document.createTextNode(currentText);
  host.appendChild(textNode);
  return textNode;
}

function agenticTrailingNewlineCount(value) {
  const match = String(value || '').match(/[ \t]*(?:\n[ \t]*)+$/);
  return match ? (match[0].match(/\n/g) || []).length : 0;
}

function appendAgenticLiveAssistantText(host, value) {
  const textNode = agenticLiveTextNode(host);
  if (!textNode) return false;
  let chunk = String(value || '').replace(/\r\n?/g, '\n');
  if (!textNode.data) {
    if (!chunk.trim()) return true;
    chunk = chunk.replace(/^(?:[ \t]*\n)+/, '');
  }
  const trailingMatch = chunk.match(/[ \t]*(?:\n[ \t]*)+$/);
  if (trailingMatch) {
    const trailing = trailingMatch[0];
    const prefix = chunk.slice(0, chunk.length - trailing.length).replace(/[ \t]+$/, '');
    const previousTrailing = prefix
      ? 0
      : Number(host.dataset.agenticLiveTrailingNewlines || agenticTrailingNewlineCount(textNode.data.slice(-128)) || 0);
    const incomingTrailing = (trailing.match(/\n/g) || []).length;
    const keptTrailing = Math.min(incomingTrailing, Math.max(0, 2 - previousTrailing));
    chunk = `${prefix}${'\n'.repeat(keptTrailing)}`;
    host.dataset.agenticLiveTrailingNewlines = String(Math.min(2, previousTrailing + keptTrailing));
  } else {
    host.dataset.agenticLiveTrailingNewlines = '0';
  }
  if (chunk) textNode.appendData(chunk);
  return true;
}

function appendAgenticLiveReasoningText(host, value) {
  const textNode = agenticLiveTextNode(host);
  if (!textNode) return false;
  const chunk = String(value || '');
  if (!chunk) return true;
  const tail = textNode.data.slice(-1);
  const combined = appendAgenticReasoningChunk(tail, chunk);
  textNode.appendData(combined.slice(tail.length));
  return true;
}

function scheduleAgenticLivePostMutation() {
  if (agenticLivePostMutationFrame) return;
  agenticLivePostMutationFrame = window.requestAnimationFrame(() => {
    agenticLivePostMutationFrame = 0;
    const target = agenticOutputScrollElement(document.getElementById('agenticMessages'));
    if (!target) return;
    if (state.agenticPinnedToBottom) {
      pinAgenticOutputToBottom(target);
    }
    syncAgenticJumpToLatestButton();
    const find = conversationFindState('agentic');
    if (find.open && String(find.query || '').trim()) {
      syncConversationFindHighlights('agentic', { scroll: false });
    }
  });
}

function appendAgenticLiveOutput(runId, text) {
  const id = String(runId || '').trim();
  const chunk = String(text || '');
  if (!id || !chunk) return false;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id) || activeAgenticRun();
  if (!run || agenticRunIdValue(run) !== id) return false;
  const box = document.getElementById('agenticMessages');
  if (!box) return false;
  const scrollEl = agenticOutputScrollElement(box);
  const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
  const previousScrollTop = Number(scrollEl?.scrollTop || state.agenticScrollTop || 0);
  let output = box.querySelector('[data-agentic-live-output]');
  let renderedFromState = false;
  if (!output) {
    if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
    output = box.querySelector('[data-agentic-live-output]');
    renderedFromState = true;
  }
  if (!output) {
    restoreAgenticOutputAfterMutation(scrollEl, { shouldStickToBottom, previousScrollTop, frameCount: 8 });
    return true;
  }
  const placeholder = box.querySelector('[data-agentic-live-placeholder]');
  if (placeholder) placeholder.remove();
  if (!renderedFromState) {
    prepareAgenticLivePlainHost(output);
    appendAgenticLiveAssistantText(output, chunk);
    agenticLiveOutputAppendCount += 1;
  }
  scheduleAgenticLivePostMutation();
  return true;
}

function appendAgenticLiveThinking(runId, text) {
  const id = String(runId || '').trim();
  const chunk = String(text || '');
  if (!id || !chunk) return false;
  const run = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((row) => agenticRunIdValue(row) === id) || activeAgenticRun();
  if (!run || agenticRunIdValue(run) !== id) return false;
  const box = document.getElementById('agenticMessages');
  if (!box) return false;
  const scrollEl = agenticOutputScrollElement(box);
  const shouldStickToBottom = Boolean(state.agenticPinnedToBottom);
  const previousScrollTop = Number(scrollEl?.scrollTop || state.agenticScrollTop || 0);
  let output = findAgenticLiveThinkingHost(box, run);
  let renderedFromState = false;
  if (!output) {
    if (!renderAgenticRunMessagesFromState(id)) renderAgenticMessages();
    output = findAgenticLiveThinkingHost(box, run);
    renderedFromState = true;
  }
  if (!output) {
    restoreAgenticOutputAfterMutation(scrollEl, { shouldStickToBottom, previousScrollTop, frameCount: 8 });
    return true;
  }
  const placeholder = box.querySelector('[data-agentic-live-placeholder]');
  if (placeholder) placeholder.remove();
  if (!renderedFromState) {
    prepareAgenticLivePlainHost(output);
    appendAgenticLiveReasoningText(output, chunk);
    agenticLiveThinkingPatchCount += 1;
  }
  scheduleAgenticLivePostMutation();
  return true;
}

function agenticContextPanelOpen(key) {
  return state.agenticContextPanels?.[key] !== false;
}

function renderAgenticContextPanel(key, label, meta, content) {
  const open = agenticContextPanelOpen(key);
  return `
    <details class="agentic-context-panel" data-agentic-context-panel="${escAttr(key)}" ${open ? 'open' : ''}>
      <summary class="agentic-context-summary">
        <span>${esc(label)}</span>
        ${meta ? `<span class="agentic-context-meta" data-agentic-context-meta="${escAttr(key)}">${esc(meta)}</span>` : ''}
      </summary>
      <div class="agentic-context-body">${content}</div>
    </details>
  `;
}

function bindAgenticContextPanels(host) {
  host?.querySelectorAll('[data-agentic-context-panel]').forEach((panel) => {
    panel.addEventListener('toggle', () => {
      const key = String(panel.getAttribute('data-agentic-context-panel') || '').trim();
      if (!key) return;
      state.agenticContextPanels = {
        ...(state.agenticContextPanels || {}),
        [key]: Boolean(panel.open)
      };
    });
  });
}

function renderAgenticAnswerViewer() {
  const run = selectedAgenticRun();
  if (!run) {
    return `
      <section class="agentic-answer-viewer">
        <div class="agentic-section-head">
          <div>
            <p class="eyebrow">답변</p>
            <h3>새 작업</h3>
          </div>
          <div class="agentic-answer-actions">
            <button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" hidden>최신으로 이동</button>
            ${conversationFindToolbarHtml('agentic')}
          </div>
        </div>
        <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
          <div id="agenticMessages" class="messages chat-messages agentic-messages" role="log" aria-label="Agentic 실행 대화" aria-live="polite"></div>
        </div>
      </section>
    `;
  }

  const status = String(run.status || 'completed');
  const finishedAt = agenticRunTimeLabel(run.completedAt || run.updatedAt || run.startedAt);
  const commandBadge = renderAgenticCommandBadge(run);

  return `
    <section class="agentic-answer-viewer">
      <div class="agentic-section-head">
        <div>
          <p class="eyebrow">답변</p>
          <h3>${esc(agenticRunTitle(run))}</h3>
          <p class="agentic-answer-subtitle">LLM 출력</p>
        </div>
        <div class="agentic-answer-actions">
          <button type="button" class="secondary slim-btn agentic-jump-latest hidden" id="agenticJumpToLatestBtn" hidden>최신으로 이동</button>
          ${conversationFindToolbarHtml('agentic')}
          ${commandBadge}
          <span class="pill ${agenticStatusTone(status)}">${esc(status)}</span>
        </div>
      </div>
      <div class="chat-scroll-wrap workspace-message-stage agentic-message-stage">
        <div id="agenticMessages" class="messages chat-messages agentic-messages" role="log" aria-label="Agentic 실행 대화" aria-live="polite"></div>
      </div>
      ${finishedAt ? `<div class="agentic-answer-meta"><span>${esc(finishedAt)}</span></div>` : ''}
    </section>
  `;
}

function captureAgenticPromptFocus(host) {
  const promptEl = document.getElementById('agenticTaskPrompt');
  if (!promptEl || document.activeElement !== promptEl || !host.contains(promptEl)) return null;
  return {
    start: Number(promptEl.selectionStart || 0),
    end: Number(promptEl.selectionEnd || promptEl.selectionStart || 0),
    direction: promptEl.selectionDirection || 'none',
    scrollTop: Number(promptEl.scrollTop || 0),
    scrollLeft: Number(promptEl.scrollLeft || 0)
  };
}

function restoreAgenticPromptFocus(host, snapshot) {
  if (!snapshot || state.agenticGitModalOpen || host.classList.contains('hidden')) return;
  const promptEl = document.getElementById('agenticTaskPrompt');
  if (!promptEl || !promptEl.isConnected || promptEl.disabled) return;
  const active = document.activeElement;
  if (active && ![document.body, document.documentElement, host].includes(active) && active.isConnected) return;
  if (!focusElementWithoutScroll(promptEl)) return;
  const length = String(promptEl.value || '').length;
  const start = Math.max(0, Math.min(length, Number(snapshot.start || 0)));
  const end = Math.max(start, Math.min(length, Number(snapshot.end || start)));
  if (typeof promptEl.setSelectionRange === 'function') {
    promptEl.setSelectionRange(start, end, snapshot.direction || 'none');
  }
  promptEl.scrollTop = Math.max(0, Number(snapshot.scrollTop || 0));
  promptEl.scrollLeft = Math.max(0, Number(snapshot.scrollLeft || 0));
}

function detachAgenticMessagesForViewRender() {
  agenticOutputMutationObserver?.disconnect();
  agenticOutputMutationObserver = null;
  const box = document.getElementById('agenticMessages');
  if (box) box.remove();
  return box;
}

function renderAgenticModelControl() {
  const lockedModel = agenticThreadModel();
  const selectedModel = lockedModel || resolveAgenticModelSelection();
  const capable = agenticCapableModelRecords();
  const selectedRecord = findModelRecord(selectedModel);
  const rows = selectedModel && !capable.some((row) => row.id === selectedModel)
    ? [{
        ...(selectedRecord || {}),
        id: selectedModel,
        label: String(selectedRecord?.label || selectedModel).trim() || selectedModel
      }, ...capable]
    : capable;
  state.agenticModel = selectedModel;
  const disabled = Boolean(lockedModel || state.modelOptionsLoading || agenticInputBlocked());
  const helperText = lockedModel
    ? '이 대화에서는 모델이 고정됩니다'
    : state.modelOptionsLoading
      ? '모델 목록을 불러오는 중입니다'
      : '첫 실행 후 이 대화에 고정됩니다';
  return `
    <label class="agentic-model-control">
      <span>모델</span>
      <select id="agenticModelSelect" aria-label="Agentic 모델" ${disabled ? 'disabled' : ''}>
        ${rows.map((row) => `
          <option value="${escAttr(row.id)}" title="${escAttr(row.id)}" ${row.id === selectedModel ? 'selected' : ''}>${esc(row.label || row.id)}</option>
        `).join('')}
      </select>
      <small>${esc(helperText)}</small>
    </label>
  `;
}

function renderAgenticView(options: any = {}) {
  const host = document.getElementById('view-agentic');
  if (!host) return;
  const promptFocus = captureAgenticPromptFocus(host);
  const preservedMessages = options.preserveMessages === true
    ? detachAgenticMessagesForViewRender()
    : null;
  const hasWorkspace = Boolean(state.agenticWorkspaceId);
  const workspaceTitle = state.agenticWorkspaceDisplayName || '선택된 workspace 없음';
  const workspaceRoot = state.agenticWorkspaceRootLabel || 'private agent를 실행하기 전에 project folder를 선택하세요.';
  const run = activeAgenticRun();
  const runStatus = String(run?.status || '').trim().toLowerCase();
  const inputBlocked = agenticInputBlocked(run);
  const runButtonLabel = runStatus === 'waiting_approval' ? '승인 대기' : inputBlocked ? '실행 중' : '실행';
  const gitStatus = state.agenticGitStatus && typeof state.agenticGitStatus === 'object' ? state.agenticGitStatus : null;
  const progress = agenticCurrentActivity(agenticTodoPanelRun());
  const runCount = Array.isArray(state.agenticRuns) ? state.agenticRuns.length : 0;

  if (!preservedMessages) unmountAgenticMessages();
  host.innerHTML = `
    <div class="agentic-shell agentic-layout">
      <aside class="panel agentic-sidebar">
        <section class="agentic-workspace-card ${hasWorkspace ? 'ready' : 'empty'}">
          <div class="agentic-section-head">
            <div>
              <p class="eyebrow">WORKSPACE</p>
              <h3>${esc(workspaceTitle)}</h3>
            </div>
            <span class="pill ${hasWorkspace ? 'good' : 'warning'}">${hasWorkspace ? '준비됨' : '필수'}</span>
          </div>
          <p class="agentic-workspace-root">${esc(workspaceRoot)}</p>
          ${renderAgenticWorkspaceScopeSummary()}
          ${renderAgenticWorkspaceActions(hasWorkspace)}
        </section>

        ${renderAgenticContextPanel('git', 'Git', agenticGitStatusLabel(gitStatus), renderAgenticGitPanel(hasWorkspace))}

        ${renderAgenticContextPanel('tasks', '진행 단계', progress.runLabel, `
          <div id="agenticTodoPanelMount">
            ${renderAgenticTodoPanel()}
          </div>
        `)}

        ${renderAgenticContextPanel('runs', '실행 기록', `${formatNumber(runCount)}개`, `
          <section class="agentic-run-panel">
            <div class="agentic-run-panel-toolbar">
              <span>이전 실행을 선택해 결과를 다시 볼 수 있습니다.</span>
              <button type="button" class="secondary slim-btn" id="newAgenticConversationBtn" ${inputBlocked ? 'disabled' : ''}>새 대화</button>
            </div>
            ${renderAgenticRunList()}
          </section>
        `)}

      </aside>

      <main class="panel agentic-main">
        ${renderAgenticAnswerViewer()}

        <div class="composer-shell agentic-composer-panel" data-agentic-composer="true">
          <label class="composer-field">
            <span class="composer-label">작업</span>
            <div id="agenticAttachmentPreview" class="chat-attachment-preview hidden"></div>
            <div class="composer-input-shell">
              <textarea id="agenticTaskPrompt" ${hasWorkspace ? '' : 'disabled'} placeholder="작업 내용을 입력하세요. Enter 전송, Shift+Enter 줄바꿈">${esc(state.agenticTaskDraft || '')}</textarea>
              ${renderAgenticCommandMenu(!hasWorkspace || agenticInputBlocked(run))}
              <input id="agenticFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
              <button type="button" id="startAgenticRunBtn" class="composer-send-btn" ${!state.agenticWorkspaceId || agenticInputBlocked(run) || Number(state.agenticAttachmentPendingCount || 0) > 0 ? 'disabled' : ''}>${esc(Number(state.agenticAttachmentPendingCount || 0) > 0 ? '첨부 처리 중...' : runButtonLabel)}</button>
            </div>
          </label>
          <div class="composer-footer">
            <div class="composer-meta">
              ${renderAgenticModelControl()}
              <span class="notice ${hasWorkspace ? 'good' : 'warning'}">${hasWorkspace ? '선택한 workspace 범위를 사용합니다.' : '실행 전에 workspace를 선택하세요.'}</span>
            </div>
            <div class="toolbar wrap workspace-composer-secondary-actions">
              <button type="button" class="secondary slim-btn danger" id="cancelAgenticRunBtn" ${state.agenticRunning && !state.agenticCanceling ? '' : 'disabled'}>${state.agenticCanceling ? '중단 중...' : '취소'}</button>
            </div>
          </div>
        </div>
      </main>
    </div>
    ${renderAgenticGitModal(hasWorkspace)}
  `;
  if (preservedMessages) {
    const placeholder = document.getElementById('agenticMessages');
    if (placeholder) placeholder.replaceWith(preservedMessages);
  }
  resizeAgenticPrompt();
  renderAgenticAttachmentPreview();
  if (!preservedMessages || !renderAgenticRunMessagesFromState(options.refreshRunId)) {
    renderAgenticMessages();
  }
  bindAgenticContextPanels(host);
  bindAgenticOutputScroll();
  restoreAgenticPromptFocus(host, promptFocus);
}

function renderViews() {
  const agentic = document.getElementById('view-agentic');
  const admin = document.getElementById('view-admin');

  mountChatView();
  if (agentic) {
    agentic.innerHTML = '';
    renderAgenticView();
  }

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






function applyAgenticWorkspaceSelection(workspace, options = {}) {
  workspace = workspace && typeof workspace === 'object' ? workspace : {};
  const workspaceId = String(workspace.id || workspace.workspaceId || '').trim();
  if (!workspaceId) return false;
  state.agenticRunsRefreshGeneration = Math.max(0, Number(state.agenticRunsRefreshGeneration || 0)) + 1;
  state.agenticWorkspaceId = workspaceId;
  state.agenticWorkspaceRootLabel = String(workspace.rootLabel || workspace.root || '').trim();
  state.agenticWorkspaceDisplayName = String(workspace.displayName || workspace.name || state.agenticWorkspaceRootLabel || '').trim();
  state.agenticWorkspacePolicy = workspace.policy && typeof workspace.policy === 'object' ? workspace.policy : null;
  state.agenticRuns = [];
  state.agenticRunId = '';
  state.agenticSelectedRunId = '';
  state.agenticApprovals = [];
  state.agenticApprovalBusyIds = [];
  state.agenticFinalizedApprovalIds = [];
  state.agenticApprovalsLoaded = false;
  state.agenticApprovalsRefreshing = false;
  state.agenticApprovalsRefreshGeneration = Math.max(0, Number(state.agenticApprovalsRefreshGeneration || 0)) + 1;
  state.agenticGitStatus = null;
  state.agenticGitDiff = null;
  state.agenticGitWorktrees = [];
  state.agenticGitDiffPath = '';
  state.agenticGitModalOpen = false;
  state.agenticGitError = '';
  state.agenticGitCommitMessage = '';
  state.agenticGitWorktreeName = '';
  state.agenticGitWorktreeBase = '';
  saveStoredAgenticWorkspaceId(workspaceId);
  if (options.event !== false) {
    state.agenticRunEvents = [{ type: 'workspace_selected', message: state.agenticWorkspaceDisplayName }];
  }
  return true;
}

async function refreshAgenticRuns(options = {}) {
  if (!state.agenticWorkspaceId || typeof window.appApi?.listAgenticRuns !== 'function') return;
  const workspaceId = String(state.agenticWorkspaceId || '').trim();
  const refreshGeneration = Math.max(0, Number(state.agenticRunsRefreshGeneration || 0)) + 1;
  state.agenticRunsRefreshGeneration = refreshGeneration;
  const selectedId = String(Object.prototype.hasOwnProperty.call(options, 'selectedRunId')
    ? options.selectedRunId
    : state.agenticSelectedRunId || state.agenticRunId || '').trim();
  const autoSelect = options.autoSelect !== false;
  const localRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const localRunById = new Map(localRuns.map((run) => [agenticRunIdValue(run), run]).filter(([id]) => id));
  const activeRun = state.agenticRunning ? activeAgenticRun() : null;
  const out = await window.appApi.listAgenticRuns({
    workspaceId,
    limit: 100
  });
  if (refreshGeneration !== state.agenticRunsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
  let runs = Array.isArray(out?.runs) ? out.runs : [];
  runs = runs.map((run) => mergeAgenticRunPreservingLocal(run, localRunById.get(agenticRunIdValue(run))));
  if (activeRun) {
    const activeId = agenticRunIdValue(activeRun);
    if (activeId && !runs.some((run) => agenticRunIdValue(run) === activeId)) {
      runs = [activeRun, ...runs];
    }
  }
  state.agenticRuns = runs.slice(0, 100);
  const lockedModel = agenticThreadModel();
  state.agenticModel = lockedModel || resolveAgenticModelSelection();
  const activeId = state.agenticRunning ? agenticRunIdValue(activeRun) : '';
  if (activeId && state.agenticRuns.some((run) => agenticRunIdValue(run) === activeId)) {
    state.agenticSelectedRunId = activeId;
  } else if (selectedId && state.agenticRuns.some((run) => agenticRunIdValue(run) === selectedId)) {
    state.agenticSelectedRunId = selectedId;
  } else if (autoSelect) {
    state.agenticSelectedRunId = agenticRunIdValue(state.agenticRuns[0] || null);
  } else {
    state.agenticSelectedRunId = '';
  }
  if (!state.agenticRunId || !state.agenticRunning) {
    state.agenticRunId = state.agenticSelectedRunId;
  }
  if (options.render !== false) renderAgenticView();
}

function startNewAgenticConversation() {
  if (state.agenticRunning) return;
  const threadId = createNewAgenticThreadId();
  state.agenticThreadId = threadId;
  state.agenticTaskDraft = '';
  state.agenticCommandMenuOpen = false;
  state.agenticAttachments = [];
  state.agenticRunEvents = [{ type: 'conversation_new', message: threadId }];
  state.agenticRunId = '';
  state.agenticSelectedRunId = '';
  state.agenticStreamRequestId = '';
  state.agenticCanceling = false;
  state.agenticModel = defaultAgenticModelId();
  state.agenticFinalReplayChunksByRunId = {};
  resetAgenticOutputScrollState();
  saveStoredAgenticThreadId(threadId);
  renderAgenticView();
  void refreshAgenticRuns({ autoSelect: false });
}

function handleAgenticStream(event) {
  if (!event || event.streamRequestId !== state.agenticStreamRequestId) return;
  const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
  if (!runId) return;
  let transcriptNeedsRender = false;
  if (event.agentic) {
    const agentic = event.agentic;
    const agenticError = agenticEventErrorMessage(agentic);
    let liveTranscriptPatched = false;
    appendAgenticRunEvent(runId, agentic);
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      agentic
    ].slice(-120);
    const type = String(agentic.type || '');
    if (type === 'section_start') {
      const heading = String(agentic.message || agentic.output?.heading || '').trim();
      const chunk = `${String(selectedAgenticRun()?.liveOutput || '').trim() ? '\n\n' : ''}## ${heading || `Section ${agentic.step || ''}`}\n\n`;
      appendAgenticRunOutput(runId, chunk);
      transcriptNeedsRender = true;
    } else if (type === 'section_delta') {
      const chunk = agentic.text || agentic.delta || '';
      appendAgenticRunOutput(runId, chunk);
      if (chunk) {
        liveTranscriptPatched = appendAgenticLiveOutput(runId, chunk);
        if (!liveTranscriptPatched) transcriptNeedsRender = true;
      }
    } else if (type === 'context_compression') {
      transcriptNeedsRender = true;
    } else if (agenticEventRequiresApproval(agentic)) {
      const chunk = `\n\n[승인 필요] 계속하려면 대기 중인 승인 요청을 검토하세요.\n\n`;
      appendAgenticRunOutput(runId, chunk);
      updateAgenticRun(runId, { status: 'waiting_approval' });
      transcriptNeedsRender = true;
      void refreshAgenticApprovals().then(() => scheduleAgenticMessagesRender());
    } else {
      const chunk = agenticError ? '' : agenticEventOutputText(agentic);
      if (chunk) {
        appendAgenticRunOutput(runId, chunk);
        if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
          liveTranscriptPatched = appendAgenticLiveOutput(runId, chunk);
          if (!liveTranscriptPatched) transcriptNeedsRender = true;
        }
      }
    }
    if (agentic.reasoning) {
      appendAgenticRunThinking(runId, agentic.reasoning);
      const thinkingPatched = appendAgenticLiveThinking(runId, agentic.reasoning);
      liveTranscriptPatched = thinkingPatched || liveTranscriptPatched;
      if (!thinkingPatched) transcriptNeedsRender = true;
    }
    if (!agenticEventRequiresApproval(agentic)) {
      if (agenticError) {
        const retrying = type === 'runtime_retry' || agentic?.output?.retrying === true || String(agentic?.output?.status || '').trim() === 'retrying';
        updateAgenticRun(runId, retrying
          ? {
              status: 'running',
              error: agenticError,
              errorDetails: agentic.output && typeof agentic.output === 'object' ? agentic.output : null,
              updatedAt: new Date().toISOString()
            }
          : {
              status: 'failed',
              error: agenticError,
              errorDetails: agentic.output && typeof agentic.output === 'object' ? agentic.output : null,
              completedAt: new Date().toISOString()
            });
        showChatNotice(`Agentic 오류: ${agenticError}`, 'danger');
      } else {
        updateAgenticRun(runId, { status: 'running' });
      }
    }
    if (agenticEventNeedsTranscriptRender(type) && !(agenticEventCanPatchLiveTranscript(type) && liveTranscriptPatched)) {
      transcriptNeedsRender = true;
    }
  }
  if (event.delta) {
    // Agentic progress renders from event.agentic; this OpenAI-compatible delta is the final replay.
    appendAgenticFinalReplayChunk(runId, event.delta);
  }
  if (event.reasoning) {
    appendAgenticRunEvent(runId, { type: 'reasoning_delta', step: 0, reasoning: event.reasoning });
    appendAgenticRunThinking(runId, event.reasoning);
    if (!appendAgenticLiveThinking(runId, event.reasoning)) transcriptNeedsRender = true;
  }
  if (event.error) {
    const streamError = agenticStreamErrorEvent(event);
    appendAgenticRunEvent(runId, streamError);
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      streamError
    ].slice(-120);
    updateAgenticRun(runId, {
      error: String(streamError.message || ''),
      errorDetails: streamError.output,
      status: 'failed'
    });
    clearAgenticFinalReplay(runId);
    transcriptNeedsRender = true;
  }
  if (transcriptNeedsRender) {
    scheduleAgenticMessagesRender();
  }
  if (event.done) {
    const finalReplayText = takeAgenticFinalReplayText(runId).trim();
    if (finalReplayText) {
      updateAgenticRun(runId, {
        finalText: finalReplayText,
        updatedAt: new Date().toISOString()
      });
    }
    if (agenticMessagesRenderFrame) {
      flushAgenticMessagesRender();
    } else if (!renderAgenticRunMessagesFromState(runId)) {
      renderAgenticMessages();
    }
  }
}


async function selectAgenticWorkspace() {
  if (state.agenticRunning || Number(state.agenticAttachmentPendingCount || 0) > 0 || typeof window.appApi?.selectAgenticWorkspace !== 'function') return;
  try {
    const out = await window.appApi.selectAgenticWorkspace({
      title: 'Agentic workspace 선택',
      buttonLabel: 'workspace 선택'
    });
    if (out?.canceled) return;
    const workspace = out?.workspace && typeof out.workspace === 'object' ? out.workspace : {};
    applyAgenticWorkspaceSelection(workspace);
    await refreshAgenticApprovals();
    await refreshAgenticRuns({ render: false });
    await refreshAgenticGit({ render: false });
    renderAgenticView();
  } catch (err) {
    state.agenticRunEvents = [{
      type: 'workspace_error',
      message: err?.message || String(err || 'workspace_select_failed')
    }];
    renderAgenticView();
  }
}

function addAgenticWorkspaceOpenEvent(type, message) {
  state.agenticRunEvents = [
    ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
    { type, message }
  ].slice(-120);
  renderAgenticView();
}

async function openSelectedAgenticWorkspace(action) {
  const mode = action === 'vscode' ? 'vscode' : 'explorer';
  const targetLabel = mode === 'vscode' ? 'VS Code' : '탐색기';
  if (!state.agenticWorkspaceId) {
    addAgenticWorkspaceOpenEvent('workspace_open_error', 'workspace를 먼저 선택하세요.');
    return;
  }
  const apiName = mode === 'vscode' ? 'openAgenticWorkspaceInVSCode' : 'openAgenticWorkspaceInExplorer';
  const opener = window.appApi?.[apiName];
  if (typeof opener !== 'function') {
    addAgenticWorkspaceOpenEvent('workspace_open_error', `${targetLabel} 열기 API를 사용할 수 없습니다.`);
    return;
  }
  try {
    await opener({ workspaceId: state.agenticWorkspaceId });
    addAgenticWorkspaceOpenEvent('workspace_opened', `${targetLabel}로 workspace를 열었습니다.`);
  } catch (err) {
    addAgenticWorkspaceOpenEvent('workspace_open_error', `${targetLabel}로 열기 실패: ${err?.message || err}`);
  }
}

async function restoreAgenticWorkspaceSelection() {
  if (state.agenticWorkspaceId || typeof window.appApi?.listAgenticWorkspaces !== 'function') return;
  try {
    const out = await window.appApi.listAgenticWorkspaces();
    const workspaces = Array.isArray(out?.workspaces) ? out.workspaces : [];
    const storedId = loadStoredAgenticWorkspaceId();
    const workspace = workspaces.find((row) => String(row?.id || row?.workspaceId || '').trim() === storedId) || workspaces[0];
    if (!workspace) {
      saveStoredAgenticWorkspaceId('');
      return;
    }
    if (applyAgenticWorkspaceSelection(workspace, { event: false })) {
      await refreshAgenticApprovals();
      await refreshAgenticRuns({ render: false });
      await refreshAgenticGit({ render: false });
      renderAgenticView();
    }
  } catch {
    // Best-effort restore only; manual selection remains available.
  }
}

async function refreshAgenticApprovals() {
  const workspaceId = String(state.agenticWorkspaceId || '').trim();
  const refreshGeneration = Math.max(0, Number(state.agenticApprovalsRefreshGeneration || 0)) + 1;
  state.agenticApprovalsRefreshGeneration = refreshGeneration;
  if (!workspaceId || typeof window.appApi?.listAgenticApprovals !== 'function') {
    state.agenticApprovals = [];
    state.agenticApprovalsLoaded = Boolean(workspaceId);
    state.agenticApprovalsRefreshing = false;
    return;
  }
  state.agenticApprovalsRefreshing = true;
  try {
    const out = await window.appApi.listAgenticApprovals({ workspaceId });
    if (refreshGeneration !== state.agenticApprovalsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
    state.agenticApprovals = Array.isArray(out?.approvals) ? out.approvals : [];
    state.agenticApprovalsLoaded = true;
  } catch {
    if (refreshGeneration !== state.agenticApprovalsRefreshGeneration || workspaceId !== String(state.agenticWorkspaceId || '').trim()) return;
    state.agenticApprovals = [];
    state.agenticApprovalsLoaded = false;
  } finally {
    if (refreshGeneration === state.agenticApprovalsRefreshGeneration && workspaceId === String(state.agenticWorkspaceId || '').trim()) {
      state.agenticApprovalsRefreshing = false;
    }
  }
}

async function decideAgenticApproval(approvalId, approved, approvalRunId = '') {
  const id = String(approvalId || '').trim();
  if (!id || typeof window.appApi?.decideAgenticApproval !== 'function') return;
  if ((Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).includes(id)) return;
  const listedApproval = (Array.isArray(state.agenticApprovals) ? state.agenticApprovals : [])
    .find((row) => String(row?.id || '').trim() === id);
  const targetRunId = String(approvalRunId || listedApproval?.runId || listedApproval?.run_id || currentAgenticRunIdForApproval()).trim();
  const targetRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
    .find((run) => agenticRunIdValue(run) === targetRunId);
  const targetThreadId = agenticRunThreadId(targetRun) || (targetRunId === currentAgenticRunIdForApproval()
    ? String(state.agenticThreadId || '').trim()
    : '');
  const targetModel = String(
    targetRun?.model ||
    agenticThreadModel(targetThreadId) ||
    (targetThreadId ? state.agenticModel : '') ||
    ''
  ).trim();
  if (targetThreadId) {
    state.agenticThreadId = targetThreadId;
    saveStoredAgenticThreadId(targetThreadId);
  }
  if (targetModel) state.agenticModel = targetModel;
  const approvalStreamRequestId = approved === true
    ? `agentic-approval-stream-${Date.now()}-${Math.random().toString(16).slice(2)}`
    : '';
  if (approved === true && targetRunId) {
    state.agenticRunning = true;
    state.agenticRunId = targetRunId;
    state.agenticSelectedRunId = targetRunId;
    state.agenticStreamRequestId = approvalStreamRequestId;
    const marker = '\n\n[승인됨] Agentic 작업을 이어서 진행합니다...\n\n';
    appendAgenticRunOutput(targetRunId, marker);
  }
  state.agenticApprovalBusyIds = [...new Set([...(Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []), id])];
  state.agenticRunEvents = [
    ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
    { type: approved ? 'approval_approving' : 'approval_rejecting', message: id }
  ].slice(-120);
  renderAgenticView();
  try {
    const out = await window.appApi.decideAgenticApproval({
      approvalId: id,
      approved: approved === true,
      continue: false
    });
    state.agenticFinalizedApprovalIds = [...new Set([
      ...(Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : []),
      id
    ])].slice(-500);
    await refreshAgenticApprovals();
    const continuation = approved === true && typeof window.appApi?.resumeAgenticRun === 'function'
      ? await window.appApi.resumeAgenticRun({
          approvalId: id,
          runId: targetRunId,
          ...(targetThreadId ? { threadId: targetThreadId } : {}),
          model: targetModel,
          stream: true,
          streamRequestId: approvalStreamRequestId
        })
      : null;
    if (targetRunId) {
      if (approved === true && continuation) {
        const continuationText = String(continuation.finalText || continuation.error || '').trim();
        const continuationStatus = continuation.status || (continuation.ok ? 'completed' : 'failed');
        const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((run) => agenticRunIdValue(run) === targetRunId);
        const finalEvents = mergeAgenticFinalEventList(
          currentRun?.agenticEvents || currentRun?.events || [],
          Array.isArray(continuation?.events) ? continuation.events : []
        );
        updateAgenticRun(targetRunId, {
          status: continuationStatus,
          finalText: continuationText || currentRun?.liveOutput || currentRun?.finalText || '',
          liveOutput: currentRun?.liveOutput || continuationText || currentRun?.finalText || '',
          liveThinking: currentRun?.liveThinking || currentRun?.thinking || '',
          agenticEvents: finalEvents,
          completedAt: new Date().toISOString()
        });
      } else if (approved === true) {
        updateAgenticRun(targetRunId, {
          status: 'failed',
          error: 'approval_continuation_missing',
          completedAt: new Date().toISOString()
        });
      } else if (approved !== true) {
        updateAgenticRun(targetRunId, {
          status: 'rejected',
          completedAt: new Date().toISOString()
        });
      }
    }
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      { type: approved ? 'approval_approved' : 'approval_rejected', message: id },
      ...(continuation
        ? [{
            type: continuation.ok ? 'approval_continuation' : 'approval_continuation_error',
            message: continuation.finalText || continuation.error || continuation.runId || ''
          }]
        : [])
    ];
    if (continuation) {
      await refreshAgenticRuns({ render: false });
    }
  } catch (err) {
    const errorMessage = err?.message || String(err || 'approval_failed');
    if (errorMessage.includes('approval_already_decided') || errorMessage.includes('approval_not_found')) {
      state.agenticFinalizedApprovalIds = [...new Set([
        ...(Array.isArray(state.agenticFinalizedApprovalIds) ? state.agenticFinalizedApprovalIds : []),
        id
      ])].slice(-500);
      await refreshAgenticApprovals();
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: 'approval_stale', message: id }
      ];
    } else {
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: 'approval_error', message: errorMessage }
      ];
    }
  } finally {
    state.agenticApprovalBusyIds = (Array.isArray(state.agenticApprovalBusyIds) ? state.agenticApprovalBusyIds : []).filter((row) => row !== id);
    if (approved === true) {
      clearAgenticFinalReplay(targetRunId);
      state.agenticRunning = false;
      state.agenticStreamRequestId = '';
    }
    await refreshAgenticGit({ render: false });
  }
  renderAgenticView();
}

function handleAgenticApprovalClick(button) {
  if (!button) return false;
  const approvalId = button.getAttribute('data-agentic-approval');
  const approvalRunId = button.getAttribute('data-agentic-approval-run-id');
  const approved = button.getAttribute('data-agentic-decision') === 'approve';
  void decideAgenticApproval(approvalId, approved, approvalRunId);
  return true;
}

async function startAgenticRun() {
  if (state.agenticRunning || state.agenticCanceling || typeof window.appApi?.startAgenticRun !== 'function') return;
  if (Number(state.agenticAttachmentPendingCount || 0) > 0) {
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      { type: 'attachment_pending', message: '첨부 처리가 끝난 뒤 실행해 주세요.' }
    ].slice(-120);
    renderAgenticView();
    return;
  }
  const promptEl = document.getElementById('agenticTaskPrompt');
  const agenticAttachmentsForSend = [...(Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])];
  const rawPrompt = String(state.agenticTaskDraft || promptEl?.value || '').trim();
  const hasTextAttachments = agenticAttachmentsForSend.some((attachment) => String(attachment?.kind || '') === 'text');
  const prompt = rawPrompt || (agenticAttachmentsForSend.length ? (hasTextAttachments ? CHAT_TEXT_DEFAULT_PROMPT : CHAT_IMAGE_DEFAULT_PROMPT) : '');
  const promptCommand = agenticCommandFromPrompt(prompt);
  const displayPrompt = promptCommand ? promptCommand.prompt : prompt;
  const promptWithAttachments = buildPromptWithTextAttachments(prompt, agenticAttachmentsForSend).trim();
  const userContent = buildUserMessageContent(prompt, agenticAttachmentsForSend);
  const workspaceId = String(state.agenticWorkspaceId || '').trim();
  if (!workspaceId || (!promptWithAttachments && !agenticAttachmentsForSend.length)) return;
  const startedAt = new Date().toISOString();
  const pendingRunId = `agentic_run_client_${Date.now()}`;
  const streamRequestId = `agentic-stream-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const threadId = String(state.agenticThreadId || '').trim() || createNewAgenticThreadId();
  const modelEl = document.getElementById('agenticModelSelect');
  const selectedModel = String(modelEl?.value || state.agenticModel || '').trim();
  const capableSelectedModel = agenticCapableModelRecords().some((row) => row.id === selectedModel)
    ? selectedModel
    : '';
  const agenticModel = agenticThreadModel(threadId) ||
    capableSelectedModel ||
    resolveAgenticModelSelection();
  if (!agenticModel) {
    state.agenticRunEvents = [
      ...(Array.isArray(state.agenticRunEvents) ? state.agenticRunEvents : []),
      { type: 'model_error', message: 'Agentic 모델을 선택하세요.' }
    ].slice(-120);
    renderAgenticView();
    return;
  }
  state.agenticModel = agenticModel;
  state.agenticStreamRequestId = streamRequestId;
  state.agenticThreadId = threadId;
  saveStoredAgenticThreadId(threadId);
  const existingRuns = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const pendingRun = {
    runId: pendingRunId,
    threadId,
    thread_id: threadId,
    workspaceId,
    workspace_id: workspaceId,
    model: agenticModel,
    status: 'running',
    prompt: displayPrompt,
    rawPrompt: prompt,
    raw_prompt: prompt,
    ...(promptCommand ? { agenticCommand: promptCommand, agentic_command: promptCommand } : {}),
    finalText: '',
    liveOutput: '',
    liveThinking: '',
    agenticEvents: [{ type: 'run_start', message: 'Agentic run requested' }],
    startedAt
  };
  state.agenticRunning = true;
  state.agenticCanceling = false;
  state.agenticRunId = pendingRunId;
  state.agenticSelectedRunId = pendingRunId;
  resetAgenticOutputScrollState();
  state.agenticRuns = [pendingRun, ...existingRuns].slice(0, 100);
  state.agenticRunEvents = [{ type: 'run_start', message: 'Agentic 실행을 요청했습니다' }];
  state.agenticTaskDraft = '';
  state.agenticCommandMenuOpen = false;
  state.agenticAttachments = [];
  if (promptEl) promptEl.value = '';
  renderAgenticView({ preserveMessages: true, refreshRunId: pendingRunId });
  let rejectedModelMismatch = false;
  try {
    const out = await window.appApi.startAgenticRun({
      workspaceId,
      prompt: promptWithAttachments,
      runId: pendingRunId,
      model: agenticModel,
      stream: true,
      streamRequestId,
      threadId,
      userContent,
      attachments: chatAttachmentMetadataList(agenticAttachmentsForSend)
    });
    const runId = String(out?.runId || out?.run_id || pendingRunId);
    const status = out?.status || (out?.ok ? 'completed' : 'failed');
    const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((run) => agenticRunIdValue(run) === pendingRunId);
    const completedCommand = out?.agenticCommand || out?.agentic_command || currentRun?.agenticCommand || currentRun?.agentic_command || promptCommand;
    const errorText = String(out?.error || out?.body?.error?.message || out?.body?.message?.error || '').trim();
    const returnedFinalText = String(out?.finalText || out?.body?.choices?.[0]?.message?.content || out?.body?.message?.content || '').trim();
    const finalText = returnedFinalText || (status === 'failed'
      ? String(currentRun?.finalText || '')
      : String(currentRun?.finalText || currentRun?.liveOutput || ''));
    const errorDetails = out?.errorDetails && typeof out.errorDetails === 'object'
      ? out.errorDetails
      : out?.error_details && typeof out.error_details === 'object'
        ? out.error_details
        : currentRun?.errorDetails || currentRun?.error_details || null;
    const finalEvents = mergeAgenticFinalEventList(
      currentRun?.agenticEvents || currentRun?.events || state.agenticRunEvents || [],
      Array.isArray(out?.events) ? out.events : []
    );
    const completedAt = out?.completedAt || new Date().toISOString();
    state.agenticRunId = runId;
    state.agenticSelectedRunId = runId;
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      { type: status === 'waiting_approval' ? 'run_waiting_approval' : out?.ok ? 'run_completed' : 'run_failed', message: out?.body?.error?.message || runId || status }
    ];
    state.agenticRuns = [
      {
        runId,
        threadId,
        thread_id: threadId,
        workspaceId,
        workspace_id: workspaceId,
        model: agenticModel,
        status,
        prompt: displayPrompt,
        rawPrompt: prompt,
        raw_prompt: prompt,
        ...(completedCommand ? { agenticCommand: completedCommand, agentic_command: completedCommand } : {}),
        finalText,
        liveOutput: currentRun?.liveOutput || finalText,
        liveThinking: currentRun?.liveThinking || currentRun?.thinking || '',
        agenticEvents: finalEvents,
        error: errorText,
        ...(errorDetails ? { errorDetails, error_details: errorDetails } : {}),
        startedAt,
        completedAt
      },
      ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : []).filter((run) => {
        const id = agenticRunIdValue(run);
        return id !== pendingRunId && id !== runId;
      })
    ].slice(0, 100);
    await refreshAgenticRuns({ render: false });
  } catch (err) {
    const message = err?.message || String(err || 'agentic_run_failed');
    const runErrorEvent = {
      type: 'run_error',
      message,
      output: {
        ok: false,
        status: 'failed',
        error: message,
        ...(err?.name ? { code: String(err.name) } : {})
      }
    };
    if (String(message).includes('agentic_thread_model_mismatch')) {
      rejectedModelMismatch = true;
      state.agenticRunId = '';
      state.agenticSelectedRunId = '';
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        { type: 'model_error', message: '이 대화에 고정된 모델을 다시 불러옵니다.' }
      ].slice(-120);
      state.agenticRuns = (Array.isArray(state.agenticRuns) ? state.agenticRuns : [])
        .filter((run) => agenticRunIdValue(run) !== pendingRunId);
      try {
        await refreshAgenticRuns({ render: false, autoSelect: false });
      } catch {
        // Keep the rejected optimistic row removed even when history refresh fails.
      }
      state.agenticModel = agenticThreadModel(threadId) || defaultAgenticModelId();
    } else {
      const currentRun = (Array.isArray(state.agenticRuns) ? state.agenticRuns : []).find((run) => agenticRunIdValue(run) === pendingRunId);
      state.agenticRunId = pendingRunId;
      state.agenticSelectedRunId = pendingRunId;
      state.agenticRunEvents = [
        ...state.agenticRunEvents,
        runErrorEvent
      ];
      state.agenticRuns = [
        {
          ...pendingRun,
          ...(currentRun || {}),
          status: 'failed',
          finalText: '',
          error: message,
          agenticEvents: mergeAgenticFinalEventList(
            currentRun?.agenticEvents || currentRun?.events || pendingRun.agenticEvents || [],
            [runErrorEvent]
          ),
          completedAt: new Date().toISOString()
        },
        ...(Array.isArray(state.agenticRuns) ? state.agenticRuns : []).filter((run) => agenticRunIdValue(run) !== pendingRunId)
      ].slice(0, 100);
    }
  } finally {
    clearAgenticFinalReplay(pendingRunId);
    clearAgenticFinalReplay(state.agenticRunId);
    if (state.agenticStreamRequestId === streamRequestId) {
      state.agenticRunning = false;
      state.agenticStreamRequestId = '';
    }
    state.agenticCanceling = false;
    await refreshAgenticApprovals();
    await refreshAgenticGit({ render: false });
    renderAgenticView({
      preserveMessages: true,
      refreshRunId: state.agenticSelectedRunId || (rejectedModelMismatch ? '' : pendingRunId)
    });
  }
}

async function cancelAgenticRun() {
  if (state.agenticCanceling || typeof window.appApi?.cancelAgenticRun !== 'function') return;
  const runId = String(state.agenticRunId || state.agenticSelectedRunId || '').trim();
  state.agenticCanceling = true;
  renderAgenticView();
  try {
    const out = await window.appApi.cancelAgenticRun({
      runId,
      reason: 'renderer_canceled'
    });
    const canceledAt = out?.canceledAt || new Date().toISOString();
    const cancelEvent = { type: 'run_cancel', message: out?.ok ? '취소를 요청했습니다' : '활성 실행이 없습니다' };
    if (runId && out?.ok) {
      appendAgenticRunEvent(runId, cancelEvent);
      updateAgenticRun(runId, {
        status: 'cancelled',
        completedAt: canceledAt
      });
      clearAgenticFinalReplay(runId);
    }
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      cancelEvent
    ];
    renderAgenticView();
  } catch (err) {
    state.agenticCanceling = false;
    if (runId) {
      appendAgenticRunEvent(runId, { type: 'run_cancel_error', message: err?.message || String(err || 'cancel_failed') });
    }
    state.agenticRunEvents = [
      ...state.agenticRunEvents,
      { type: 'run_cancel_error', message: err?.message || String(err || 'cancel_failed') }
    ];
    renderAgenticView();
  }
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
      if (agenticMessagesRenderFrame) {
        flushAgenticMessagesRender();
      } else if (!renderAgenticRunMessagesFromState(runId)) {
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
      if (agenticMessagesRenderFrame) flushAgenticMessagesRender();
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
        fullRenderCount: agenticMessagesFullRenderCount,
        partialRenderCount: agenticRunPartialRenderCount,
        liveOutputAppendCount: agenticLiveOutputAppendCount,
        liveThinkingPatchCount: agenticLiveThinkingPatchCount,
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
