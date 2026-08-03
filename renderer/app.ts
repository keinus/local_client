const {
  isSingleMaterializeChangeSet,
  ensureWikiChangeSetSelections,
  wikiChangeSetItemIncluded,
  setWikiChangeSetItemIncluded,
  includedWikiChangeSetItemIds,
  wikiChangeSetOmissionAccepted,
  setWikiChangeSetOmissionAccepted,
  acceptedWikiChangeSetOmissionUnitIds,
  wikiChangeSetCoverageBlockReason,
  materializeDraftForChangeSet,
  rememberMaterializeDraft,
  clearMaterializeDraft,
  clearDirtyMaterializeDrafts,
  hasDirtyMaterializeDrafts,
  buildWikiChangeSetApplyPayload
} = require('../src/wikiChangeSetReviewState');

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
const WIKI_TAB_DEFS = Object.freeze([
  { id: 'wiki', label: 'Wiki' },
  { id: 'raw', label: 'Sources' }
]);
const WIKI_TABS = new Set(WIKI_TAB_DEFS.map((tab) => tab.id));
const WIKI_DEFAULT_CATEGORIES = Object.freeze(['concept', 'source_summary', 'uncategorized']);
const WIKI_TREE_LARGE_LIST_THRESHOLD = 1000;
const WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT = 40;
const WIKI_TREE_NODE_PAGE_RENDER_LIMIT = 100;
const WIKI_LIST_FILTER_PAGE_LIMIT = 300;

const ADMIN_SECTIONS = Object.freeze([
  { key: 'runtime', label: '연결', detail: 'Upstream 모델과 토큰' },
  { key: 'retrieval', label: 'RAG', detail: '검색 기본값과 vector' },
  { key: 'skills', label: 'Skills', detail: 'Built-in and user skills' },
  { key: 'tools', label: 'Agentic Tools', detail: 'Tool policies and processes' },
  { key: 'mcp', label: 'MCP', detail: 'Servers and packages' },
  { key: 'history', label: 'History', detail: '질의와 응답 검토' },
  { key: 'advanced', label: '고급', detail: '세부 튜닝' }
]);

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);
const SESSION_PRESETS = {
  balanced: { docTopK: 20 },
  deep: { docTopK: 30 },
  fast: { docTopK: 8 }
};

const CHAT_HISTORY_COMPACTION = Object.freeze({
  preserveRecentMessages: 2,
  partialSummaryChars: 2600,
  fullSummaryChars: 1600,
  partialPerMessageChars: 280,
  fullPerMessageChars: 160
});

const HISTORY_RECENT_LIMIT = 600;
const HISTORY_ACTIVE_THREAD_LIMIT = 2000;
const WORKSPACE_CHAT_MAX_TOKENS = 8192;
const WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE = Object.freeze({ role: 'system', content: '' });
const workspacePromptResources = {
  historyCompactionSummaryFull: '',
  historyCompactionSummaryRecent: ''
};
let workspaceAnswerPolicyMessage = WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE;
let lastRagCompactionNoticeKey = '';

const STORAGE_KEY_PREFIX = 'personal-archive';
const LEGACY_STORAGE_KEY_PREFIX = 'local-rag';
const LAST_ACTIVE_THREAD_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-active-thread-id`;
const LAST_AGENTIC_WORKSPACE_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-agentic-workspace-id`;
const LAST_AGENTIC_THREAD_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:last-agentic-thread-id`;
const AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY = `${STORAGE_KEY_PREFIX}:agentic-smoke-render-hook`;
const LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-active-thread-id`;
const LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-agentic-workspace-id`;
const LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:last-agentic-thread-id`;
const LEGACY_AGENTIC_SMOKE_RENDER_HOOK_STORAGE_KEY = `${LEGACY_STORAGE_KEY_PREFIX}:agentic-smoke-render-hook`;
const BYTES_PER_MB = 1024 * 1024;
const PREPARED_RAG_PAYLOAD_BODY_SOFT_LIMIT_BYTES = 6 * BYTES_PER_MB;
const PREPARED_RAG_PAYLOAD_DOC_TOP_K_LIMIT = 20;
const DEFAULT_WIKI_MAX_RAW_SOURCE_CHARS = 40000;
const CHAT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CHAT_TEXT_MIME_TYPES = new Set([
  'application/javascript',
  'application/json',
  'application/sql',
  'application/toml',
  'application/typescript',
  'application/xml',
  'application/x-httpd-php',
  'application/x-javascript',
  'application/x-sh',
  'application/x-yaml',
  'text/css',
  'text/csv',
  'text/html',
  'text/javascript',
  'text/markdown',
  'text/plain',
  'text/tab-separated-values',
  'text/xml',
  'text/yaml'
]);
const CHAT_TEXT_EXTENSIONS = new Set([
  '.bat',
  '.c',
  '.cfg',
  '.conf',
  '.cpp',
  '.cs',
  '.css',
  '.csv',
  '.env',
  '.go',
  '.h',
  '.hpp',
  '.htm',
  '.html',
  '.ini',
  '.java',
  '.js',
  '.json',
  '.jsonl',
  '.jsx',
  '.log',
  '.markdown',
  '.md',
  '.php',
  '.ps1',
  '.py',
  '.rb',
  '.rs',
  '.sh',
  '.sql',
  '.toml',
  '.ts',
  '.tsx',
  '.tsv',
  '.txt',
  '.xml',
  '.yaml',
  '.yml'
]);
const CHAT_TEXT_FILENAMES = new Set(['dockerfile', 'makefile', '.env', '.gitignore']);
const CHAT_ATTACHMENT_ACCEPT = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/*',
  '.txt',
  '.md',
  '.markdown',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.tsx',
  '.jsx',
  '.json',
  '.jsonl',
  '.csv',
  '.tsv',
  '.xml',
  '.yaml',
  '.yml',
  '.log',
  '.ini',
  '.toml',
  '.sql',
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.sh',
  '.bat',
  '.ps1',
  '.env'
].join(',');
const CHAT_TEXT_ATTACHMENT_ACCEPT = CHAT_ATTACHMENT_ACCEPT
  .split(',')
  .filter((value) => !value.startsWith('image/'))
  .join(',');
const CHAT_ATTACHMENT_MAX_COUNT = 4;
const CHAT_IMAGE_MAX_SOURCE_BYTES = 8 * BYTES_PER_MB;
const CHAT_IMAGE_MAX_OUTPUT_BYTES = 700 * 1024;
const CHAT_IMAGE_MAX_EDGE = 1536;
const CHAT_IMAGE_THUMB_MAX_EDGE = 320;
const CHAT_IMAGE_DEFAULT_PROMPT = '첨부한 이미지에 대해 답변해줘.';
const CHAT_TEXT_DEFAULT_PROMPT = '첨부 파일 내용을 검토해줘.';
const AGENTIC_COMMAND_LABELS = Object.freeze({
  plan: '플랜',
  implement: '구현',
  debug: '디버그',
  review: '리뷰',
  delegate: '분담',
  design: '디자인',
  misra: 'MISRA'
});
const AGENTIC_COMMAND_TOKENS = Object.freeze({
  plan: '/plan',
  implement: '/구현',
  debug: '/debug',
  review: '/review',
  delegate: '/delegate',
  design: '/design',
  misra: '/misra'
});
const AGENTIC_COMMAND_ALIASES = Object.freeze({
  plan: 'plan',
  planning: 'plan',
  '계획': 'plan',
  implement: 'implement',
  implementation: 'implement',
  impl: 'implement',
  '구현': 'implement',
  debug: 'debug',
  debugging: 'debug',
  '디버그': 'debug',
  review: 'review',
  '리뷰': 'review',
  delegate: 'delegate',
  delegation: 'delegate',
  '분담': 'delegate',
  design: 'design',
  ui: 'design',
  ux: 'design',
  frontend: 'design',
  'front-end': 'design',
  visual: 'design',
  '디자인': 'design',
  misra: 'misra'
});
const AGENTIC_COMMAND_MENU_ITEMS = Object.freeze([
  { action: 'attach', label: '파일 첨부' },
  { command: 'plan', label: '플랜' },
  { command: 'design', label: '디자인' },
  { command: 'misra', label: 'MISRA' },
  { command: 'review', label: '리뷰' },
  { command: 'debug', label: '디버그' },
  { command: 'delegate', label: '분담' }
]);
const CHAT_TEXT_MAX_SOURCE_BYTES = 1 * BYTES_PER_MB;
const CHAT_TEXT_PREVIEW_MAX_CHARS = 1200;
const MAX_CONTEXT_BUDGET_CHARS = 1000000;
const MIN_UPSTREAM_MAX_BYTES = 32768;
const MAX_UPSTREAM_MAX_BYTES = 8 * BYTES_PER_MB;
const DEFAULT_UPSTREAM_MAX_BYTES = 100 * 1024;
const SESSION_PRESET_LABELS = Object.freeze({
  balanced: 'Balanced',
  deep: 'Deep Wiki',
  fast: 'Fast'
});

function createConversationFindState() {
  return {
    open: false,
    query: '',
    activeIndex: 0,
    matchCount: 0,
    returnFocusId: ''
  };
}

const state = {
  view: 'workspace',
  threadId: 'default',
  model: 'local-mvp-model',
  modelOptions: [],
  modelOptionsLoading: false,
  modelOptionsError: '',
  modelOptionsSourceUrl: '',
  adminModelOptions: [],
  adminModelOptionsLoading: false,
  adminModelOptionsError: '',
  adminModelOptionsSourceUrl: '',
  ragEnabled: true,
  agenticEnabled: false,
  docTopK: 20,
  stream: true,
  threads: [],
  messages: [],
  pendingMessages: [],
  activeChatRequestId: '',
  activeStreamRequestId: '',
  activeChatThreadId: '',
  historyRefreshGeneration: 0,
  jobs: [],
  sending: false,
  cancelingChat: false,
  ragSearching: false,
  ragSearchDebug: null,
  ragSearchDebugRequestId: '',
  status: null,
  workspaceStatusExpanded: false,
  docSources: [],
  historyMeta: null,
  configSnapshot: null,
  tokenMeta: null,
  chatInitialized: false,
  historyInitialized: false,
  adminSection: 'runtime',
  adminTokenVisible: false,
  adminSkills: [],
  adminSkillPacks: [],
  adminSkillPackBusy: false,
  adminSkillsLoading: false,
  adminSkillsError: '',
  adminSkillFilter: 'all',
  adminSkillQuery: '',
  adminSelectedSkillKey: '',
  adminSkillEditor: null,
  adminAgenticToolConfig: null,
  adminAgenticToolDiagnostics: null,
  adminAgenticToolLoading: false,
  adminAgenticToolError: '',
  adminAgenticProcesses: [],
  adminAgenticProcessError: '',
  adminAgenticMcpStatus: null,
  adminAgenticMcpInstallations: null,
  adminAgenticMcpError: '',
  adminAgenticMcpBusy: false,
  adminAgenticMcpJsonDraft: '',
  adminAgenticMcpSelectedServerId: '',
  adminAgenticMcpManualOpen: false,
  adminAgenticMcpManifestOpen: false,
  adminAgenticMcpManifestDraft: '',
  historyReviewThreadId: '',
  threadQuery: '',
  jobFilter: 'all',
  workspaceMode: 'chat',
  workspaceControlsExpanded: false,
  workspaceChatControlsExpanded: false,
  workspaceSidebarMode: 'threads',
  workspaceChatPinnedToBottom: true,
  workspaceChatScrollTop: 0,
  workspaceChatScrollRestoreToken: 0,
  workspaceChatUserScrollToken: 0,
  workspaceChatProgrammaticScroll: false,
  workspaceChatProgrammaticScrollToken: 0,
  workspaceChatProgrammaticScrollUntil: 0,
  workspaceChatProgrammaticScrollTargetTop: 0,
  agenticPinnedToBottom: true,
  agenticScrollTop: 0,
  agenticScrollRestoreToken: 0,
  agenticUserScrollToken: 0,
  agenticUserScrollIntentUntil: 0,
  agenticProgrammaticScroll: false,
  agenticProgrammaticScrollToken: 0,
  agenticProgrammaticScrollUntil: 0,
  agenticProgrammaticScrollTargetTop: 0,
  agenticContextPanels: {
    git: false,
    tasks: true,
    runs: true
  },
  conversationFind: {
    workspace: createConversationFindState(),
    agentic: createConversationFindState()
  },
  agenticWorkspaceId: '',
  agenticWorkspaceRootLabel: '',
  agenticWorkspaceDisplayName: '',
  agenticWorkspacePolicy: null,
  agenticGitStatus: null,
  agenticGitDiff: null,
  agenticGitWorktrees: [],
  agenticGitScope: 'unstaged',
  agenticGitDiffPath: '',
  agenticGitModalOpen: false,
  agenticGitBusy: false,
  agenticGitError: '',
  agenticGitCommitMessage: '',
  agenticGitWorktreeName: '',
  agenticGitWorktreeBase: '',
  agenticThreadId: loadStoredAgenticThreadId() || createNewAgenticThreadId(),
  agenticModel: 'local-mvp-model',
  agenticTaskDraft: '',
  agenticCommandMenuOpen: false,
  agenticAttachments: [],
  agenticRuns: [],
  agenticRunEvents: [],
  agenticApprovals: [],
  agenticApprovalBusyIds: [],
  agenticFinalizedApprovalIds: [],
  agenticApprovalsLoaded: false,
  agenticApprovalsRefreshing: false,
  agenticApprovalsRefreshGeneration: 0,
  agenticRunning: false,
  agenticCanceling: false,
  agenticRunId: '',
  agenticSelectedRunId: '',
  agenticStreamRequestId: '',
  agenticRunsRefreshGeneration: 0,
  agenticFinalReplayChunksByRunId: {},
  uiBusyCount: 0,
  chatDraft: '',
  chatAttachments: [],
  chatAttachmentPendingCount: 0,
  agenticAttachmentPendingCount: 0,
  knowledgeTab: 'wiki',
  wikiDocs: [],
  wikiFolders: [],
  wikiTreeChildrenByPath: {},
  wikiTreeLoadingPaths: {},
  wikiTreeErrorByPath: {},
  wikiFilterDocsByKey: {},
  wikiFilterLoadingByKey: {},
  wikiFilterErrorByKey: {},
  wikiStats: null,
  wikiSelectedPath: '',
  wikiDocSearch: '',
  wikiDocSearchDraft: '',
  wikiSearchScope: 'all',
  wikiCategoryFilter: 'all',
  wikiSourceFilter: 'all',
  wikiSortMode: 'sidebar',
  wikiTagFilter: '',
  wikiTreeCollapsedPaths: {},
  wikiRawSearch: '',
  wikiRawSearchDraft: '',
  wikiDocDetails: {},
  wikiEditorMode: 'view',
  wikiEditingPath: '',
  wikiEditorBaselineKey: '',
  wikiEditorBaselinePayload: '',
  wikiEditorDraftKey: '',
  wikiEditorDraftPayload: null,
  wikiEditorDraftFolder: '',
  wikiMaterializingPath: '',
  wikiMaterializeStreamRequestId: '',
  wikiMaterializeStreamDrafts: {},
  wikiMaterializedDocs: {},
  wikiSourceDrafts: {},
  wikiChangeSets: [],
  wikiChangeSetCurrentDocs: {},
  wikiChangeSetIncludedById: {},
  wikiChangeSetAcceptedOmissionsById: {},
  wikiMaterializeDraftsById: {},
  wikiAiDrafts: {},
  wikiRevisionsByPath: {},
  wikiRevisionLoadingPaths: {},
  wikiLintByPath: {},
  wikiLintLoadingPaths: {},
  chatWikiDraft: null,
  wikiCreateDraft: null,
  wikiFolderDraft: null,
  wikiFolderMoveDraft: null,
  wikiMoveSelectedPaths: [],
  wikiSelectionModeByLayer: { wiki: false, raw: false },
  wikiBulkMoveTargetByLayer: { wiki: 'wiki', raw: 'raw' },
  wikiRawTitle: '',
  wikiRawTags: '',
  wikiRawSummary: '',
  wikiRawBody: '',
  wikiImportFolderPath: '',
  wikiImportTargetMode: 'folder_name',
  wikiImportTargetPath: '',
  wikiImportConflictPolicy: 'skip',
  wikiImportJobId: '',
  wikiKbImportJobId: '',
  wikiVectorDrainJobId: '',
  wikiVectorRebuildJobId: '',
  lastAppliedWikiVectorDrainJobId: '',
  lastAppliedWikiVectorRebuildJobId: '',
  lastAppliedWikiImportJobId: '',
  lastNotifiedWikiImportJobId: '',
  lastAppliedWikiKbImportJobId: '',
  lastNotifiedWikiKbImportJobId: '',
  knowledgeMobilePane: 'list'
};

let jobsPollTimer = null;
let workspaceConversationRenderFrame = 0;
let workspaceConversationRenderOptions: any = null;
let agenticMessagesRenderFrame = 0;
let agenticMessagesFullRenderCount = 0;
let agenticRunPartialRenderCount = 0;
let agenticLiveOutputAppendCount = 0;
let agenticLiveThinkingPatchCount = 0;
let agenticLivePostMutationFrame = 0;
let agenticOutputMutationObserver: MutationObserver | null = null;
let agenticLazyCodeByKey = new Map();

function mergeWorkspaceConversationRenderOptions(previous: any = {}, next: any = {}) {
  return {
    ...(previous || {}),
    ...(next || {}),
    forceScrollToBottom: Boolean(previous?.forceScrollToBottom || next?.forceScrollToBottom),
    forceScrollFromAnyPosition: Boolean(previous?.forceScrollFromAnyPosition || next?.forceScrollFromAnyPosition)
  };
}

function scheduleWorkspaceConversationRender(options: any = {}) {
  workspaceConversationRenderOptions = mergeWorkspaceConversationRenderOptions(workspaceConversationRenderOptions, options);
  if (workspaceConversationRenderFrame) return;
  workspaceConversationRenderFrame = window.requestAnimationFrame(() => {
    workspaceConversationRenderFrame = 0;
    const nextOptions = workspaceConversationRenderOptions || {};
    workspaceConversationRenderOptions = null;
    renderWorkspaceConversation(nextOptions);
  });
}

function flushWorkspaceConversationRender() {
  if (!workspaceConversationRenderFrame && !workspaceConversationRenderOptions) return;
  if (workspaceConversationRenderFrame) {
    window.cancelAnimationFrame(workspaceConversationRenderFrame);
    workspaceConversationRenderFrame = 0;
  }
  const nextOptions = workspaceConversationRenderOptions || {};
  workspaceConversationRenderOptions = null;
  renderWorkspaceConversation(nextOptions);
}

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

function createNewThreadId() {
  return `thread-${Date.now()}`;
}

function createNewAgenticThreadId() {
  return `agentic-${Date.now()}`;
}

function readStoragePreference(primaryKey, legacyKey = '') {
  if (!window.localStorage) return '';
  const current = String(window.localStorage.getItem(primaryKey) || '').trim();
  if (current || !legacyKey) return current;
  const legacy = String(window.localStorage.getItem(legacyKey) || '').trim();
  if (legacy) {
    window.localStorage.setItem(primaryKey, legacy);
  }
  return legacy;
}

function writeStoragePreference(primaryKey, legacyKey, value) {
  if (!window.localStorage) return;
  const normalized = String(value || '').trim();
  if (normalized) {
    window.localStorage.setItem(primaryKey, normalized);
    if (legacyKey) window.localStorage.setItem(legacyKey, normalized);
    return;
  }
  window.localStorage.removeItem(primaryKey);
  if (legacyKey) window.localStorage.removeItem(legacyKey);
}

function saveStoredActiveThreadId(threadId) {
  try {
    writeStoragePreference(LAST_ACTIVE_THREAD_STORAGE_KEY, LEGACY_LAST_ACTIVE_THREAD_STORAGE_KEY, threadId);
  } catch {
    // Best-effort UI preference only.
  }
}

function saveStoredAgenticThreadId(threadId) {
  try {
    writeStoragePreference(LAST_AGENTIC_THREAD_STORAGE_KEY, LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY, threadId);
  } catch {
    // Best-effort UI preference only.
  }
}

function saveStoredAgenticWorkspaceId(workspaceId) {
  try {
    writeStoragePreference(LAST_AGENTIC_WORKSPACE_STORAGE_KEY, LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY, workspaceId);
  } catch {
    // Best-effort UI preference only.
  }
}

function loadStoredAgenticThreadId() {
  try {
    return readStoragePreference(LAST_AGENTIC_THREAD_STORAGE_KEY, LEGACY_LAST_AGENTIC_THREAD_STORAGE_KEY);
  } catch {
    return '';
  }
}

function loadStoredAgenticWorkspaceId() {
  try {
    return readStoragePreference(LAST_AGENTIC_WORKSPACE_STORAGE_KEY, LEGACY_LAST_AGENTIC_WORKSPACE_STORAGE_KEY);
  } catch {
    return '';
  }
}

async function persistActiveThreadId(threadId) {
  const value = String(threadId || '').trim() || 'default';
  saveStoredActiveThreadId(value);
  if (typeof window.appApi?.setActiveHistoryThread !== 'function') return value;
  try {
    await window.appApi.setActiveHistoryThread({
      threadId: value,
      model: state.model,
      ragEnabled: Boolean(state.ragEnabled),
      kbId: 'wiki'
    });
    state.historyMeta = {
      ...(state.historyMeta || {}),
      lastActiveThreadId: value
    };
  } catch {
    // Best-effort persistence. localStorage fallback remains available.
  }
  return value;
}

function esc(value) {
  return String(value == null ? '' : value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value == null ? null : value));
}

function formatTime(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('ko-KR');
}

function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '-';
  return num.toLocaleString('ko-KR');
}

function wikiStatCount(group, key) {
  const stats = state.wikiStats && typeof state.wikiStats === 'object' ? state.wikiStats : {};
  const rows = Array.isArray(stats[group]) ? stats[group] : [];
  const keyField = group === 'byType' ? 'type' : group === 'byLayer' ? 'layer' : 'key';
  const target = String(key || '').trim();
  const row = rows.find((item) => String(item?.[keyField] || '').trim() === target);
  const count = Number(row?.count || 0);
  return Number.isFinite(count) ? count : 0;
}

function formatCharsCompact(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '-';
  if (num >= 1000000) {
    const scaled = num / 1000000;
    const digits = scaled >= 10 ? 0 : 1;
    return `${scaled.toFixed(digits)}M chars`;
  }
  if (num >= 1000) {
    const scaled = num / 1000;
    const digits = scaled >= 10 ? 0 : 1;
    return `${scaled.toFixed(digits)}k chars`;
  }
  return `${formatNumber(num)} chars`;
}

function wikiRawSourceLimitChars() {
  const candidates = [
    state.configSnapshot?.applied?.wiki?.maxRawSourceChars,
    state.configSnapshot?.saved?.wiki?.maxRawSourceChars,
    state.configSnapshot?.defaults?.wiki?.maxRawSourceChars
  ];
  const configured = candidates
    .map((value) => Number(value))
    .find((value) => Number.isFinite(value) && value > 0);
  return Math.floor(configured || DEFAULT_WIKI_MAX_RAW_SOURCE_CHARS);
}

function renderWikiRawBodySizeMeter(bodyMarkdown) {
  const currentChars = String(bodyMarkdown || '').length;
  const limitChars = wikiRawSourceLimitChars();
  const overBy = Math.max(0, currentChars - limitChars);
  const remaining = Math.max(0, limitChars - currentChars);
  const statusClass = overBy > 0 ? 'danger' : 'good';
  const statusText = overBy > 0
    ? `초과 ${formatNumber(overBy)} chars`
    : `남음 ${formatNumber(remaining)} chars`;
  return `
    <div class="wiki-body-size-meter ${statusClass}" data-wiki-raw-body-size-meter>
      <span class="wiki-body-size-label">원본 본문 크기</span>
      <strong>${esc(`${formatNumber(currentChars)} / ${formatNumber(limitChars)} chars`)}</strong>
      <span class="pill ${statusClass}">${esc(statusText)}</span>
      <span class="wiki-body-size-config">${esc('wiki.maxRawSourceChars')}</span>
    </div>
  `;
}

function updateWikiRawBodySizeMeter(textarea) {
  if (!textarea) return;
  const container = textarea.closest('.knowledge-body-field, .wiki-raw-editor-section');
  const meter = container?.querySelector('[data-wiki-raw-body-size-meter]');
  if (!meter) return;
  meter.outerHTML = renderWikiRawBodySizeMeter(textarea.value || '');
}

const WIKI_FRESHNESS_META = Object.freeze({
  current: { label: '최신', tone: 'good' },
  synced: { label: '최신', tone: 'good' },
  needs_refresh: { label: '갱신 필요', tone: 'warning' },
  draft_ready: { label: '초안 준비', tone: 'accent' },
  conflict: { label: '충돌', tone: 'danger' }
});

const WIKI_MANAGEMENT_META = Object.freeze({
  llm_managed: { label: 'LLM 관리', tone: 'accent' },
  human_curated: { label: '사람 관리', tone: 'neutral' },
  hybrid: { label: '혼합 관리', tone: 'good' },
  source: { label: 'Source', tone: 'neutral' }
});

function wikiDocFreshnessStatus(doc) {
  const value = String(doc?.freshness_status || doc?.freshnessStatus || '').trim().toLowerCase();
  if (value === 'current' || value === 'synced') return 'current';
  if (Object.prototype.hasOwnProperty.call(WIKI_FRESHNESS_META, value)) return value;
  if (doc?.has_conflict || doc?.conflict) return 'conflict';
  if (doc?.draft_ready || doc?.pending_change_set_id || doc?.pendingChangeSetId) return 'draft_ready';
  if (doc?.needs_refresh || doc?.stale) return 'needs_refresh';
  return 'current';
}

function wikiDocManagementMode(doc) {
  const value = String(doc?.management_mode || doc?.managementMode || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WIKI_MANAGEMENT_META, value)) return value;
  if (doc?.layer === 'raw') return 'source';
  return Number(doc?.source_link_count || doc?.linked_raw_paths?.length || doc?.source_links?.length || 0) > 0
    ? 'llm_managed'
    : 'human_curated';
}

function renderWikiFreshnessBadge(doc, options = {}) {
  if (!doc) return '';
  const status = wikiDocFreshnessStatus(doc);
  const meta = WIKI_FRESHNESS_META[status] || WIKI_FRESHNESS_META.current;
  const compact = options.compact ? ' compact' : '';
  return `<span class="wiki-status-badge freshness ${escAttr(meta.tone)}${compact}" data-wiki-freshness="${escAttr(status)}">${esc(meta.label)}</span>`;
}

function renderWikiManagementBadge(doc, options = {}) {
  if (!doc) return '';
  const mode = wikiDocManagementMode(doc);
  const meta = WIKI_MANAGEMENT_META[mode] || WIKI_MANAGEMENT_META.human_curated;
  const compact = options.compact ? ' compact' : '';
  return `<span class="wiki-status-badge management ${escAttr(meta.tone)}${compact}" data-wiki-management-mode="${escAttr(mode)}">${esc(meta.label)}</span>`;
}

function wikiSourceDraftState(rawPath) {
  const key = String(rawPath || '').trim();
  if (!key || !state.wikiSourceDrafts || typeof state.wikiSourceDrafts !== 'object') return null;
  return state.wikiSourceDrafts[key] || null;
}

function wikiSourceDraftValue(doc) {
  const draft = wikiSourceDraftState(doc?.path);
  return draft ? String(draft.value || '') : String(doc?.body_markdown || doc?.bodyMarkdown || '');
}

function wikiSourceDraftIsDirty(rawPath) {
  return Boolean(wikiSourceDraftState(rawPath)?.dirty);
}

function hasDirtyWikiSourceDrafts() {
  return Object.values(state.wikiSourceDrafts || {}).some((draft) => Boolean(draft?.dirty));
}

function wikiEditorSessionKey() {
  const mode = String(state.wikiEditorMode || 'view');
  if (!['edit', 'create', 'createRaw'].includes(mode)) return '';
  return `${mode}:${String(state.wikiEditingPath || state.wikiSelectedPath || 'new')}`;
}

function serializedWikiEditorPayload(payload) {
  const row = payload && typeof payload === 'object' ? payload : {};
  return JSON.stringify({
    path: String(row.path || ''),
    title: String(row.title || ''),
    type: String(row.type || ''),
    category: String(row.category || ''),
    managementMode: String(row.managementMode || ''),
    sortOrder: Number(row.sortOrder || 0),
    summary: String(row.summary || ''),
    tags: Array.isArray(row.tags) ? row.tags.map((tag) => String(tag || '')) : [],
    bodyMarkdown: String(row.bodyMarkdown || '')
  });
}

function captureWikiEditorBaseline() {
  const key = wikiEditorSessionKey();
  if (!key || state.wikiEditorBaselineKey === key || !document.getElementById('wikiDetailBody')) return;
  state.wikiEditorBaselineKey = key;
  state.wikiEditorBaselinePayload = serializedWikiEditorPayload(wikiDetailFormPayload());
}

function wikiEditorFormIsDirty() {
  const key = wikiEditorSessionKey();
  if (!key || state.wikiEditorBaselineKey !== key || !document.getElementById('wikiDetailBody')) return false;
  return serializedWikiEditorPayload(wikiDetailFormPayload()) !== String(state.wikiEditorBaselinePayload || '');
}

function rememberWikiEditorDraftFromForm() {
  const key = wikiEditorSessionKey();
  if (!key || !document.getElementById('wikiDetailBody')) return;
  state.wikiEditorDraftKey = key;
  state.wikiEditorDraftPayload = wikiDetailFormPayload();
  state.wikiEditorDraftFolder = document.getElementById('wikiDetailFolder')?.value?.trim() || '';
}

function clearWikiEditorBaseline() {
  state.wikiEditorBaselineKey = '';
  state.wikiEditorBaselinePayload = '';
  state.wikiEditorDraftKey = '';
  state.wikiEditorDraftPayload = null;
  state.wikiEditorDraftFolder = '';
}

function rememberWikiSourceDraft(rawPath, value) {
  const key = String(rawPath || '').trim();
  if (!key) return null;
  const doc = wikiDocByPath(key);
  const existing = wikiSourceDraftState(key);
  const baseline = existing ? String(existing.baseline || '') : String(doc?.body_markdown || doc?.bodyMarkdown || '');
  const next = {
    baseline,
    value: String(value || ''),
    dirty: String(value || '') !== baseline,
    updatedAt: Date.now()
  };
  state.wikiSourceDrafts = { ...(state.wikiSourceDrafts || {}), [key]: next };
  return next;
}

function clearWikiSourceDraft(rawPath) {
  const key = String(rawPath || '').trim();
  if (!key || !state.wikiSourceDrafts || typeof state.wikiSourceDrafts !== 'object') return;
  delete state.wikiSourceDrafts[key];
}

function syncWikiSourceDirtyUi(rawPath) {
  const key = String(rawPath || '').trim();
  if (!key) return;
  const dirty = wikiSourceDraftIsDirty(key);
  Array.from(document.querySelectorAll('[data-wiki-source-dirty]')).filter((badge) => String(badge.dataset.wikiSourceDirty || '') === key).forEach((badge) => {
    badge.hidden = !dirty;
    badge.classList.toggle('hidden', !dirty);
  });
  Array.from(document.querySelectorAll('[data-wiki-save-source-body]')).filter((button) => String(button.dataset.wikiSaveSourceBody || '') === key).forEach((button) => {
    button.disabled = !dirty;
  });
  Array.from(document.querySelectorAll('[data-wiki-save-and-materialize]')).filter((button) => String(button.dataset.wikiSaveAndMaterialize || '') === key).forEach((button) => {
    const doc = wikiDocByPath(key);
    const linkCount = Number(doc?.wiki_link_count || doc?.linked_wiki_paths?.length || 0);
    button.textContent = linkCount > 0 ? '저장하고 연결 Wiki 갱신' : '저장하고 Wiki 초안 만들기';
  });
}

function discardWikiSourceDraft(rawPath) {
  clearWikiSourceDraft(rawPath);
  syncWikiSourceDirtyUi(rawPath);
}

function confirmWikiSourceNavigation(nextPath = '', options = {}) {
  const currentPath = String(options.path || state.wikiSelectedPath || '').trim();
  const samePath = String(nextPath || '').trim() === currentPath && !options.force;
  const sourceDirty = Boolean(currentPath && wikiSourceDraftIsDirty(currentPath) && !(samePath && state.wikiEditorMode === 'view'));
  const editorDirty = Boolean(wikiEditorFormIsDirty());
  const materializeDirty = hasDirtyMaterializeDrafts(state.wikiMaterializeDraftsById);
  if (!sourceDirty && !editorDirty && !materializeDirty) return true;
  const dirtyLabels = [
    sourceDirty ? 'Source' : '',
    editorDirty ? 'Wiki 편집 폼' : '',
    materializeDirty ? 'Wiki 초안' : ''
  ].filter(Boolean);
  const label = dirtyLabels.join('와 ');
  const ok = window.confirm(`저장하지 않은 ${label} 내용이 있습니다. 변경을 버리고 이동할까요?`);
  if (ok && sourceDirty) discardWikiSourceDraft(currentPath);
  if (ok && editorDirty) clearWikiEditorBaseline();
  if (ok && materializeDirty) {
    state.wikiMaterializeDraftsById = clearDirtyMaterializeDrafts(state.wikiMaterializeDraftsById);
  }
  return ok;
}

function formatBytesCompact(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB'];
  let scaled = num;
  let index = 0;
  while (scaled >= 1024 && index < units.length - 1) {
    scaled /= 1024;
    index += 1;
  }
  const digits = scaled >= 10 || index === 0 ? 0 : 1;
  return `${scaled.toFixed(digits)} ${units[index]}`;
}

function bytesToAdminMegabytes(value, fallbackBytes = BYTES_PER_MB) {
  const fallback = Number.isFinite(Number(fallbackBytes)) && Number(fallbackBytes) > 0 ? Number(fallbackBytes) : BYTES_PER_MB;
  const normalized = Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;
  return Math.max(1, Math.ceil(normalized / BYTES_PER_MB));
}

function previewMegabytesToBytes(raw, fallbackBytes) {
  const fallbackMb = bytesToAdminMegabytes(fallbackBytes, fallbackBytes);
  const mb = previewPositiveInt(raw, fallbackMb);
  return mb * BYTES_PER_MB;
}

function ensureMegabytesToBytes(raw, label, fallbackBytes) {
  const fallbackMb = bytesToAdminMegabytes(fallbackBytes, fallbackBytes);
  const mb = ensurePositiveInt(raw, `${label} (MB)`, fallbackMb);
  return mb * BYTES_PER_MB;
}

function latestThreadPreview(msgs) {
  const latest = Array.isArray(msgs) ? msgs[msgs.length - 1] : null;
  const content = String(latest?.content || '').replace(/\s+/g, ' ').trim();
  return content ? content.slice(0, 44) : '아직 메시지가 없습니다.';
}

function threadDisplayTitle(row) {
  const messages = Array.isArray(row?.messages) ? row.messages : [];
  const firstUser = messages.find((msg) => msg?.role === 'user' && compactConversationText(msg?.content));
  const firstMessage = messages.find((msg) => compactConversationText(msg?.content));
  const titleSource = compactConversationText(firstUser?.content || firstMessage?.content || '');
  if (titleSource) return clipConversationText(titleSource, 30);
  return String(row?.threadId || '') === 'default' ? '기본 대화' : '새 대화';
}

function threadSearchText(row) {
  return [
    row?.threadId,
    threadDisplayTitle(row),
    latestThreadPreview(row?.messages)
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function metricCardHtml(title, value, note, tone = '') {
  return `
    <article class="metric-card ${tone}">
      <span class="metric-label">${esc(title)}</span>
      <strong class="metric-value">${esc(value)}</strong>
      <span class="metric-note">${esc(note)}</span>
    </article>
  `;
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

function adminMiniStatHtml(title, value, note = '', tone = '') {
  return `
    <article class="admin-mini-stat ${tone}">
      <span class="admin-mini-stat-label">${esc(title)}</span>
      <strong class="admin-mini-stat-value">${esc(value)}</strong>
      <span class="admin-mini-stat-note">${esc(note)}</span>
    </article>
  `;
}

function adminOverviewCardHtml(title, value, note, tone = 'neutral', badge = '') {
  const statusBadge = badge
    ? `<span class="admin-overview-badge ${escAttr(tone)}">${esc(badge)}</span>`
    : '';
  return `
    <article class="admin-overview-card ${tone}">
      <div class="admin-overview-head">
        <span class="admin-overview-label">${esc(title)}</span>
        ${statusBadge}
      </div>
      <strong class="admin-overview-value">${esc(value)}</strong>
      <span class="admin-overview-note">${esc(note)}</span>
    </article>
  `;
}

function adminSectionKeys() {
  return ADMIN_SECTIONS.map((section) => section.key);
}

function normalizeAdminSection(value) {
  const key = String(value || '').trim();
  return adminSectionKeys().includes(key) ? key : 'runtime';
}

function adminSubnavHtml() {
  return `
    <section class="panel admin-subnav-panel" aria-label="Admin 하위 메뉴">
      <div class="admin-subnav" role="tablist" aria-label="Admin settings">
        ${ADMIN_SECTIONS.map((section) => `
          <button type="button" class="secondary" id="admin-tab-${escAttr(section.key)}" data-admin-section="${escAttr(section.key)}" role="tab" aria-controls="admin-panel-${escAttr(section.key)}">
            <span class="admin-subnav-label">${esc(section.label)}</span>
            <span class="admin-subnav-detail">${esc(section.detail)}</span>
          </button>
        `).join('')}
      </div>
    </section>
  `;
}

function setInfo(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof value === 'string') {
    el.textContent = value;
    return;
  }
  el.textContent = JSON.stringify(value, null, 2);
}

function parseStructuredText(value) {
  if (value && typeof value === 'object') return { ok: true, value };
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, value: null };
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  if (!/^[{[]/.test(candidate)) return { ok: false, value: null };
  try {
    const parsed = JSON.parse(candidate);
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, value: null };
  }
}

function compactJsonPreview(value, maxChars = 1200) {
  let raw = '';
  try {
    raw = JSON.stringify(value, null, 2);
  } catch {
    raw = String(value || '');
  }
  if (raw.length <= maxChars) return raw;
  return `${raw.slice(0, Math.max(0, maxChars - 20)).trimEnd()}\n... truncated ...`;
}

function structuredSummary(value) {
  if (Array.isArray(value)) return `array ${formatNumber(value.length)}`;
  if (value && typeof value === 'object') return `object ${formatNumber(Object.keys(value).length)} fields`;
  if (typeof value === 'string') return `text ${formatNumber(value.length)} chars`;
  if (value == null) return 'null';
  return typeof value;
}

function structuredScalarHtml(value) {
  if (typeof value === 'string') {
    const text = value.length > 360 ? `${value.slice(0, 357).trimEnd()}...` : value;
    return `<span class="history-json-scalar">${esc(text)}</span>`;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return `<span class="history-json-scalar">${esc(String(value))}</span>`;
  }
  if (value == null) return '<span class="history-json-scalar muted">null</span>';
  return `<pre class="history-json-compact">${esc(compactJsonPreview(value, 600))}</pre>`;
}

function structuredValueHtml(value, depth = 0) {
  if (!value || typeof value !== 'object') return structuredScalarHtml(value);
  if (depth >= 2) return `<pre class="history-json-compact">${esc(compactJsonPreview(value, 800))}</pre>`;
  if (Array.isArray(value)) {
    const rows = value.slice(0, 8);
    if (!rows.length) return '<p class="empty-note compact">빈 배열</p>';
    return `
      <ol class="history-json-list">
        ${rows.map((item, index) => `
          <li>
            <span class="history-json-key">[${esc(index)}]</span>
            ${item && typeof item === 'object'
              ? `<details><summary>${esc(structuredSummary(item))}</summary>${structuredValueHtml(item, depth + 1)}</details>`
              : structuredScalarHtml(item)}
          </li>
        `).join('')}
      </ol>
      ${value.length > rows.length ? `<p class="history-json-more">+${esc(formatNumber(value.length - rows.length))}개 항목 생략</p>` : ''}
    `;
  }

  const entries = Object.entries(value);
  const rows = entries.slice(0, 12);
  if (!rows.length) return '<p class="empty-note compact">빈 객체</p>';
  return `
    <dl class="history-json-fields">
      ${rows.map(([key, item]) => `
        <div>
          <dt>${esc(key)}</dt>
          <dd>
            ${item && typeof item === 'object'
              ? `<details><summary>${esc(structuredSummary(item))}</summary>${structuredValueHtml(item, depth + 1)}</details>`
              : structuredScalarHtml(item)}
          </dd>
        </div>
      `).join('')}
    </dl>
    ${entries.length > rows.length ? `<p class="history-json-more">+${esc(formatNumber(entries.length - rows.length))}개 필드 생략</p>` : ''}
  `;
}

function historyRoleLabel(role) {
  const value = String(role || '');
  if (value === 'user') return 'User';
  if (value === 'assistant') return 'Assistant';
  if (value === 'system') return 'System';
  if (value === 'tool') return 'Tool';
  return value || 'Message';
}

function historyContentText(message) {
  return String(message?.content || '').trim();
}

function historyContentPreview(message, maxChars = 160) {
  const text = historyContentText(message).replace(/\s+/g, ' ').trim();
  if (!text) return '(empty)';
  return text.length > maxChars ? `${text.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...` : text;
}

function historyMessageContentHtml(message, options = {}) {
  const content = String(message?.content || '');
  const parsed = parseStructuredText(content);
  if (parsed.ok) {
    return `
      <div class="history-structured-content">
        <div class="history-structured-head">
          <strong>Structured content</strong>
          <span>${esc(structuredSummary(parsed.value))}</span>
        </div>
        ${structuredValueHtml(parsed.value)}
      </div>
    `;
  }
  const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 6000;
  const preview = content.length > maxChars ? `${content.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...` : content;
  return `<p class="history-message-text">${esc(preview || '(empty)')}</p>`;
}

function historyMetadataHtml(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object' ? message.metadata_json : {};
  const keys = Object.keys(metadata);
  if (!keys.length) return '';
  return `
    <details class="details-block history-message-details">
      <summary>Metadata · ${esc(formatNumber(keys.length))} fields</summary>
      ${structuredValueHtml(metadata)}
    </details>
  `;
}

function historyMessageReviewHtml(message) {
  const role = String(message?.role || 'message');
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object' ? message.metadata_json : {};
  const chips = [
    message?.thread_id ? `thread ${message.thread_id}` : '',
    message?.message_id ? `id ${String(message.message_id).slice(0, 8)}` : '',
    metadata.source ? `source ${metadata.source}` : '',
    metadata.status ? `status ${metadata.status}` : '',
    metadata.streamed != null ? `streamed ${metadata.streamed ? 'yes' : 'no'}` : ''
  ].filter(Boolean);
  return `
    <article class="history-message-card ${escAttr(role)}">
      <div class="history-message-head">
        <div>
          <strong>${esc(historyRoleLabel(role))}</strong>
          <span>${esc(formatTime(message?.created_at))}</span>
        </div>
        ${chips.length ? `<div class="history-chip-row">${chips.map((chip) => `<span>${esc(chip)}</span>`).join('')}</div>` : ''}
      </div>
      ${historyMessageContentHtml(message)}
      ${historyMetadataHtml(message)}
    </article>
  `;
}

function resolveHistoryReviewThreadId(groups, preferredThreadId = '', fallbackThreadId = '') {
  const rows = Array.isArray(groups) ? groups : [];
  const preferredId = String(preferredThreadId || '').trim();
  if (preferredId && rows.some((row) => row.threadId === preferredId)) return preferredId;
  const fallbackId = String(fallbackThreadId || '').trim();
  if (fallbackId && rows.some((row) => row.threadId === fallbackId)) return fallbackId;
  return rows[0]?.threadId || fallbackId || preferredId || 'default';
}

function buildHistoryReviewTurns(messages) {
  const turns = [];
  let current = null;
  for (const message of Array.isArray(messages) ? messages : []) {
    const role = String(message?.role || '');
    if (role === 'user') {
      current = { user: message, assistant: null, extras: [] };
      turns.push(current);
    } else if (role === 'assistant') {
      if (!current || current.assistant) {
        current = { user: null, assistant: message, extras: [] };
        turns.push(current);
      } else {
        current.assistant = message;
      }
    } else if (current) {
      current.extras.push(message);
    } else {
      current = { user: null, assistant: null, extras: [message] };
      turns.push(current);
    }
  }
  return turns.filter((turn) => turn.user || turn.assistant || turn.extras.length);
}

function historyTurnMessageHtml(message, label, role) {
  if (!message) {
    return `
      <section class="history-turn-message ${escAttr(role)} muted">
        <div class="history-turn-message-head">
          <strong>${esc(label)}</strong>
        </div>
        <p class="history-message-text">(empty)</p>
      </section>
    `;
  }
  return `
    <section class="history-turn-message ${escAttr(role)}">
      <div class="history-turn-message-head">
        <strong>${esc(label)}</strong>
        <span>${esc(formatTime(message.created_at))}</span>
      </div>
      ${historyMessageContentHtml(message, { maxChars: 12000 })}
      ${historyMetadataHtml(message)}
    </section>
  `;
}

function historyTurnReviewHtml(turn, index) {
  const extras = Array.isArray(turn?.extras) ? turn.extras : [];
  const extraMessages = extras.length
    ? `<details class="details-block history-message-details">
        <summary>기타 메시지 ${esc(formatNumber(extras.length))}개</summary>
        <div class="history-extra-message-list">
          ${extras.map(historyMessageReviewHtml).join('')}
        </div>
      </details>`
    : '';
  return `
    <article class="history-turn-card">
      <div class="history-turn-head">
        <strong>Turn ${esc(formatNumber(index + 1))}</strong>
        <span>${esc(formatTime(turn?.user?.created_at || turn?.assistant?.created_at || 0))}</span>
      </div>
      ${historyTurnMessageHtml(turn?.user, '사용자 질의', 'user')}
      ${historyTurnMessageHtml(turn?.assistant, 'LLM 응답', 'assistant')}
      ${extraMessages}
    </article>
  `;
}

function renderAdminHistoryReview(messages, groups, meta) {
  const host = document.getElementById('historyReview');
  if (!host) return;
  const rows = Array.isArray(messages) ? messages : [];
  const threadRows = Array.isArray(groups) ? groups : [];
  const selectedThreadId = resolveHistoryReviewThreadId(threadRows, state.historyReviewThreadId, state.threadId);
  state.historyReviewThreadId = selectedThreadId;
  const selectedThread = threadRows.find((row) => row.threadId === selectedThreadId) || null;
  const selectedMessages = selectedThread ? selectedThread.messages || [] : [];
  const turns = buildHistoryReviewTurns(selectedMessages);
  host.innerHTML = `
    <div class="model-meta-grid admin-history-summary">
      ${adminMiniStatHtml('Threads', formatNumber(threadRows.length), selectedThread ? threadDisplayTitle(selectedThread) : '선택 없음', '')}
      ${adminMiniStatHtml('Loaded Messages', formatNumber(rows.length), '최근 + 선택 thread', '')}
      ${adminMiniStatHtml('Selected Turns', formatNumber(turns.length), `${formatNumber(selectedMessages.length)}개 메시지`, '')}
      ${adminMiniStatHtml('Store', meta?.mode || '-', meta?.path || 'path 없음', '')}
    </div>
    <div class="admin-history-layout">
      <section class="admin-history-column">
        <div class="admin-subhead">
          <span>Threads</span>
          <span class="pill subtle">${esc(formatNumber(threadRows.length))}</span>
        </div>
        <div class="history-thread-list">
          ${threadRows.slice(0, 24).map((row) => `
            <button type="button" class="history-thread-card ${row.threadId === selectedThreadId ? 'active' : ''}" data-history-thread-id="${escAttr(row.threadId)}">
              <strong>${esc(threadDisplayTitle(row))}</strong>
              <span>${esc(historyContentPreview([...(row.messages || [])].reverse().find((msg) => ['user', 'assistant'].includes(String(msg?.role || ''))) || {}, 140))}</span>
              <span>${esc(row.threadId)} · ${esc(formatNumber(row.messages?.length || 0))} messages · ${esc(formatTime(row.updatedAt))}</span>
            </button>
          `).join('') || '<p class="empty-note">저장된 thread가 없습니다.</p>'}
        </div>
      </section>
      <section class="admin-history-column wide">
        <div class="admin-subhead">
          <span>${esc(selectedThread ? threadDisplayTitle(selectedThread) : 'Conversation')}</span>
          <span class="pill subtle">${esc(formatNumber(turns.length))} turns</span>
        </div>
        <div class="history-message-list history-turn-list">
          ${turns.map(historyTurnReviewHtml).join('') || '<p class="empty-note">검토할 사용자 질의와 LLM 응답이 없습니다.</p>'}
        </div>
      </section>
    </div>
  `;
}
function setValue(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.value = value == null ? '' : String(value);
}

function setChecked(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  el.checked = Boolean(value);
}

function setNotice(id, text, tone = 'neutral') {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = `notice ${tone}`;
  if (id === 'ingestResultNotice') {
    const hasText = Boolean(String(text || '').trim());
    const panel = el.closest('.knowledge-status-panel');
    if (panel) {
      panel.hidden = !hasText;
      panel.classList.toggle('hidden', !hasText);
    }
  }
}

function showChatNotice(text, tone = 'neutral') {
  setNotice('chatSystemMessage', text, tone);
}

function showIngestNotice(text, tone = 'neutral') {
  setNotice('ingestResultNotice', text, tone);
}

function showAdminNotice(text, tone = 'neutral') {
  setNotice('adminNotice', text, tone);
}

function getAppApi() {
  return window.appApi && typeof window.appApi === 'object' ? window.appApi : null;
}

function showRendererBootstrapWarning(message, tone = 'warning') {
  const text = String(message || '').trim();
  if (!text) return;
  console.warn(`[PersonalArchive renderer] ${text}`);
  showAdminNotice(text, tone);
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

function workspacePromptElement() {
  return document.getElementById('chatPrompt');
}

function focusElementWithoutScroll(element) {
  if (!element || typeof element.focus !== 'function' || element.disabled) return false;
  try {
    element.focus({ preventScroll: true });
  } catch {
    element.focus();
  }
  return document.activeElement === element;
}

function setActiveWorkspacePromptValue(value) {
  state.chatDraft = String(value || '');
}

function isCompactWorkspaceViewport() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 1080px)').matches);
  } catch {
    return false;
  }
}

function workspaceChatControlsExpanded() {
  return Boolean(state.workspaceChatControlsExpanded);
}

function workspacePromptMaxHeight() {
  const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.42);
  return Math.max(180, Math.min(400, viewportLimit || 400));
}

const PROMPT_AUTOSIZE_CHAR_LIMIT = 32 * 1024;

function resizePromptElement(promptEl) {
  if (!promptEl) return;

  const maxHeight = workspacePromptMaxHeight();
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

function resizeWorkspacePrompt() {
  resizePromptElement(workspacePromptElement());
}

function resizeAgenticPrompt(promptEl = document.getElementById('agenticTaskPrompt')) {
  resizePromptElement(promptEl);
}

function scrollScrollableToBottom(el, options = {}) {
  if (!el) return;
  const smooth = Boolean(options.smooth);
  try {
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto'
    });
  } catch {
    el.scrollTop = el.scrollHeight;
  }
}

function scrollMaxTop(el) {
  if (!el) return 0;
  return Math.max(0, Number(el.scrollHeight || 0) - Number(el.clientHeight || 0));
}

function elementHasVerticalScroll(el) {
  return scrollMaxTop(el) > 1;
}

function elementAllowsVerticalScroll(el) {
  if (!el || typeof window.getComputedStyle !== 'function') return false;
  const style = window.getComputedStyle(el);
  return /(auto|scroll|overlay)/.test(String(style.overflowY || ''));
}

function workspaceChatScrollElement(el = null) {
  const box = el || document.getElementById('chatMessages');
  if (box && elementHasVerticalScroll(box)) return box;

  const workspaceView = document.getElementById('view-workspace');
  for (let node = box?.parentElement || null; node; node = node.parentElement) {
    if (elementHasVerticalScroll(node) && elementAllowsVerticalScroll(node)) return node;
    if (workspaceView && node === workspaceView) break;
  }
  if (workspaceView && elementHasVerticalScroll(workspaceView)) return workspaceView;
  return box || workspaceView || null;
}

function markWorkspaceChatProgrammaticScroll(el, targetTop) {
  const token = state.workspaceChatProgrammaticScrollToken + 1;
  state.workspaceChatProgrammaticScrollToken = token;
  state.workspaceChatProgrammaticScroll = true;
  state.workspaceChatProgrammaticScrollUntil = Number(performance?.now?.() || Date.now()) + 600;
  state.workspaceChatProgrammaticScrollTargetTop = Math.max(0, Number(targetTop || 0));
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      if (state.workspaceChatProgrammaticScrollToken !== token) return;
      state.workspaceChatProgrammaticScroll = false;
      state.workspaceChatProgrammaticScrollUntil = 0;
      state.workspaceChatProgrammaticScrollTargetTop = 0;
    });
  });
}

function isWorkspaceChatProgrammaticScroll(el) {
  if (!state.workspaceChatProgrammaticScroll || !el) return false;
  const now = Number(performance?.now?.() || Date.now());
  if (now > Number(state.workspaceChatProgrammaticScrollUntil || 0)) return false;
  return Math.abs(Number(el.scrollTop || 0) - Number(state.workspaceChatProgrammaticScrollTargetTop || 0)) <= 6;
}

function scrollDistanceFromBottom(el) {
  if (!el) return 0;
  return Math.max(0, Number(el.scrollHeight || 0) - Number(el.scrollTop || 0) - Number(el.clientHeight || 0));
}

function shouldKeepScrollAtBottom(el, threshold = 8) {
  if (!el) return false;
  return scrollDistanceFromBottom(el) <= Math.max(0, Number(threshold || 0));
}

function restoreScrollablePosition(el, scrollTop) {
  if (!el) return;
  const maxTop = scrollMaxTop(el);
  el.scrollTop = Math.max(0, Math.min(Number(scrollTop || 0), maxTop));
}

function rememberWorkspaceChatScroll(el) {
  if (!el) return;
  if (!isWorkspaceChatProgrammaticScroll(el)) {
    state.workspaceChatScrollRestoreToken += 1;
    state.workspaceChatUserScrollToken += 1;
  }
  state.workspaceChatScrollTop = Number(el.scrollTop || 0);
  state.workspaceChatPinnedToBottom = shouldKeepScrollAtBottom(el, 24);
}

function workspaceChatScrollTopBeforeRender(el) {
  if (!el) return 0;
  if (state.workspaceChatPinnedToBottom) return Number(el.scrollTop || 0);
  const saved = Number(state.workspaceChatScrollTop);
  return Number.isFinite(saved) ? saved : Number(el.scrollTop || 0);
}

function syncWorkspaceChatScrollAfterRender(el, pinned) {
  if (!el) return;
  state.workspaceChatPinnedToBottom = Boolean(pinned) || shouldKeepScrollAtBottom(el, 24);
  state.workspaceChatScrollTop = Number(el.scrollTop || 0);
}

function restoreWorkspaceChatScrollAfterRender(el, options = {}) {
  if (!el) return;
  const forceScrollToBottom = Boolean(options.forceScrollToBottom);
  const shouldStickToBottom = Boolean(options.shouldStickToBottom);
  const previousScrollTop = Number(options.previousScrollTop || 0);
  const scheduledScrollTop = Number(el.scrollTop || 0);
  const scheduledUserScrollToken = state.workspaceChatUserScrollToken;
  const frameCount = Math.max(1, Math.min(12, Number(options.scrollFrameCount || 2)));
  const restoreToken = state.workspaceChatScrollRestoreToken + 1;
  state.workspaceChatScrollRestoreToken = restoreToken;
  afterConversationRender(() => {
    if (state.workspaceChatScrollRestoreToken !== restoreToken) return;
    const targetEl = workspaceChatScrollElement(document.getElementById('chatMessages')) || el;
    if (forceScrollToBottom || shouldStickToBottom) {
      const userMovedAfterSchedule =
        state.workspaceChatUserScrollToken !== scheduledUserScrollToken ||
        (
          Math.abs(Number(targetEl.scrollTop || 0) - scheduledScrollTop) > 6 &&
          !shouldKeepScrollAtBottom(targetEl, 24)
        );
      if (userMovedAfterSchedule) {
        state.workspaceChatScrollRestoreToken += 1;
        syncWorkspaceChatScrollAfterRender(targetEl, false);
        return;
      }
      markWorkspaceChatProgrammaticScroll(targetEl, scrollMaxTop(targetEl));
      scrollScrollableToBottom(targetEl);
      syncWorkspaceChatScrollAfterRender(targetEl, true);
    } else {
      markWorkspaceChatProgrammaticScroll(targetEl, Math.max(0, Math.min(previousScrollTop, scrollMaxTop(targetEl))));
      restoreScrollablePosition(targetEl, previousScrollTop);
      syncWorkspaceChatScrollAfterRender(targetEl, false);
    }
  }, frameCount);
}

function afterConversationRender(callback, frameCount = 2) {
  let remaining = Math.max(1, Math.min(12, Number(frameCount || 2)));
  const restore = () => {
    callback();
    remaining -= 1;
    if (remaining > 0) window.requestAnimationFrame(restore);
  };
  window.requestAnimationFrame(restore);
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

function shouldHonorAsyncWorkspaceForceScroll(requested, userScrollToken) {
  if (!requested || state.workspaceChatUserScrollToken !== userScrollToken) return false;
  const scrollEl = workspaceChatScrollElement();
  return !scrollEl || shouldKeepScrollAtBottom(scrollEl, 24);
}

function syncWorkspaceRangePair(numberId, rangeId, options = {}) {
  const numberEl = document.getElementById(numberId);
  const rangeEl = document.getElementById(rangeId);
  if (!numberEl || !rangeEl) return null;

  const min = Number.isFinite(Number(options.min)) ? Number(options.min) : Number(rangeEl.min || 1) || 1;
  const max = Number.isFinite(Number(options.max)) ? Number(options.max) : Number(rangeEl.max || min) || min;
  const fallback = Number.isFinite(Number(options.fallback)) ? Number(options.fallback) : min;
  const stepped = Number(options.step || rangeEl.step || 1) || 1;
  const rawValue = Number(numberEl.value || rangeEl.value || fallback);
  const finiteValue = Number.isFinite(rawValue) ? rawValue : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(finiteValue / stepped) * stepped));

  numberEl.value = String(clamped);
  rangeEl.value = String(clamped);
  return clamped;
}

function renderWorkspaceTuningUi() {
  syncWorkspaceRangePair('sessionDocTopK', 'sessionDocTopKRange', { min: 1, max: 50, fallback: 20 });
}

function workspaceRagModeLabel() {
  return state.ragEnabled ? 'Wiki RAG' : 'RAG Off';
}

function workspaceRagTone() {
  return state.ragEnabled ? 'good' : 'warning';
}

function workspaceRetrievalLabel() {
  return state.ragEnabled ? `통합 RAG · Top-K ${formatNumber(state.docTopK)}` : 'RAG Off';
}

function currentChatStatusLabel() {
  if (state.cancelingChat) return '채팅 중단 요청 중';
  if (state.ragSearching) return 'RAG 검색 중';
  if (state.sending) return state.stream ? '응답 스트리밍 중' : '응답 생성 중';
  return '대기 중';
}

function chatStatusTone() {
  if (state.cancelingChat) return 'warning';
  if (state.ragSearching) return 'warning';
  if (state.sending) return 'good';
  return 'neutral';
}

function chatStatusDetail() {
  if (state.cancelingChat) return '현재 요청을 정리하고 연결을 해제하는 중입니다.';
  if (state.ragSearching) return 'Wiki와 허용된 MCP 근거를 찾고 있습니다.';
  if (state.sending) return state.stream ? '응답 토큰을 계속 수신하는 중입니다.' : '모델이 최종 응답을 작성하는 중입니다.';
  return '질문을 입력하면 현재 세션 설정으로 바로 전송됩니다.';
}

function currentThreadRecord() {
  return state.threads.find((row) => row.threadId === state.threadId) || null;
}

function currentThreadTitle() {
  return threadDisplayTitle(currentThreadRecord() || {
    threadId: state.threadId || 'default',
    messages: state.messages || [],
    updatedAt: Date.now()
  });
}

function currentWorkspaceMode() {
  return 'chat';
}

function syncWorkspaceSidebarMode() {
  state.workspaceSidebarMode = 'threads';
  return state.workspaceSidebarMode;
}

function workspaceStatusPillHtml(label, value, tone = '') {
  return `
    <article class="workspace-status-pill ${tone}">
      <span class="workspace-status-pill-label">${esc(label)}</span>
      <strong class="workspace-status-pill-value">${esc(value)}</strong>
    </article>
  `;
}

function workspaceSignalCardHtml(title, value, detail, tone = '') {
  return `
    <article class="workspace-signal-card ${tone}">
      <span class="workspace-signal-label">${esc(title)}</span>
      <strong class="workspace-signal-value">${esc(value)}</strong>
      <span class="workspace-signal-detail">${esc(detail)}</span>
    </article>
  `;
}

function chatSuggestionCardHtml(title, copy, prompt) {
  return `
    <button type="button" class="chat-empty-action" data-prompt-suggestion="${escAttr(prompt)}">
      <span class="chat-empty-action-label">${esc(title)}</span>
      <span class="chat-empty-action-copy">${esc(copy)}</span>
    </button>
  `;
}

function emptyConversationHtml() {
  const modelMeta = findModelRecord(state.model);
  const modelLabel = String(modelMeta?.label || modelMeta?.id || state.model || 'Model').trim() || 'Model';
  const presetKey = currentSessionPresetKey();
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || '사용자 설정';
  const wikiPageCount = wikiStatCount('byLayer', 'wiki');
  const rawSourceCount = wikiStatCount('byLayer', 'raw');
  const retrievalLabel = workspaceRetrievalLabel();
  const knowledgeLabel = `${formatNumber(wikiPageCount)} wiki / ${formatNumber(rawSourceCount)} raw`;
  const suggestions = [
    chatSuggestionCardHtml(
      'Wiki 요약',
      '승인된 Wiki 페이지를 기준으로 핵심만 빠르게 정리합니다.',
      '현재 Wiki를 기준으로 핵심 주제, 중요한 근거, 아직 비어 있는 부분을 5줄로 요약해줘.'
    ),
    chatSuggestionCardHtml(
      '근거 찾기',
      '답변에 필요한 Wiki 페이지와 raw source를 먼저 좁힙니다.',
      '이 질문과 관련된 Wiki 페이지와 원본 근거를 찾아서 어떤 근거를 읽어야 하는지 정리해줘.'
    ),
    chatSuggestionCardHtml(
      '수정 후보',
      '답변 후 Wiki에 반영할 만한 빈틈을 찾습니다.',
      '현재 Wiki 기준으로 보강하면 좋을 페이지, 빠진 개념, 추가 원본 후보를 제안해줘.'
    )
  ].join('');

  return `
    <section class="chat-empty-state">
      <div class="chat-empty-copy-block">
        <span class="chat-empty-eyebrow">START HERE</span>
        <h3 class="chat-empty-title">질문을 시작하면 이곳이 작업 타임라인이 됩니다.</h3>
        <p class="chat-empty-copy">세로 화면에서는 첫 화면에서 바로 질문을 보낼 수 있어야 하므로, 자주 쓰는 시작 패턴을 카드로 배치했습니다.</p>
      </div>
      <div class="chat-empty-meta">
        <span class="chat-empty-chip">프리셋 · ${esc(presetLabel)}</span>
        <span class="chat-empty-chip">모델 · ${esc(modelLabel)}</span>
        <span class="chat-empty-chip">검색 범위 · ${esc(retrievalLabel)}</span>
        <span class="chat-empty-chip">지식 · ${esc(knowledgeLabel)}</span>
      </div>
      <div class="chat-empty-actions">
        ${suggestions}
      </div>
    </section>
  `;
}

function bindEmptyConversationActions(container) {
  container.querySelectorAll('[data-prompt-suggestion]').forEach((button) => {
    button.addEventListener('click', () => {
      const promptEl = workspacePromptElement();
      if (!promptEl || state.sending) return;
      const value = button.dataset.promptSuggestion || '';
      state.chatDraft = value;
      promptEl.value = value;
      resizeWorkspacePrompt();
      promptEl.focus();
      promptEl.setSelectionRange(promptEl.value.length, promptEl.value.length);
    });
  });
}

function renderRagSearchDebugDetails() {
  const debug = state.ragSearchDebug && typeof state.ragSearchDebug === 'object' ? state.ragSearchDebug : null;
  if (!debug || !String(debug.query || '').trim()) return '';
  const hits = Array.isArray(debug.hits) ? debug.hits : [];
  const terms = Array.isArray(debug.terms) ? debug.terms : [];
  const bm25Query = String(debug.bm25Query || '').trim();
  const ragTrace = debug.ragTrace && typeof debug.ragTrace === 'object' ? debug.ragTrace : null;
  const status = String(debug.status || '').trim();
  const countLabel = status === 'searching' ? '검색 중' : `${formatNumber(hits.length)}개`;
  const ragTraceHtml = ragTrace ? renderRagTraceSummary(ragTrace) : '';
  const rowsHtml = hits.slice(0, 8).map((row, index) => {
    const pathValue = String(row?.path || row?.source_uri || '').trim();
    const title = String(row?.title || pathValue || 'Wiki').trim();
    const sources = Array.isArray(row?.search_sources)
      ? row.search_sources.join('+')
      : String(row?.search_match_type || 'search');
    const score = Number(row?.search_score || 0);
    const scoreText = score ? `score ${score.toFixed(2)}` : '';
    const summary = String(row?.summary || row?.body_text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    return `
      <li class="rag-debug-row">
        <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(pathValue)}">
          <strong>${esc(`${index + 1}. ${title}`)}</strong>
          <span>${esc([pathValue, sources ? `source ${sources}` : '', scoreText].filter(Boolean).join(' · '))}</span>
        </button>
        ${summary ? `<p>${esc(summary)}</p>` : ''}
      </li>
    `;
  }).join('');
  const body = status === 'error'
    ? `<p class="empty-note">검색 디버그 실패: ${esc(debug.error || 'unknown_error')}</p>`
    : hits.length
      ? `<ol class="rag-debug-list">${rowsHtml}</ol>`
      : `<p class="empty-note">${status === 'searching' ? '검색 후보를 가져오는 중입니다.' : '검색 후보가 없습니다.'}</p>`;
  return `
    <details class="details-block workspace-status-details rag-debug-details" open>
      <summary>최근 RAG 검색 결과 · ${esc(countLabel)}</summary>
      <div class="rag-debug-query">${esc(String(debug.query || '').trim())}</div>
      ${ragTraceHtml}
      ${terms.length ? `<div class="rag-debug-terms">${terms.map((term) => `<span>${esc(term)}</span>`).join('')}</div>` : ''}
      ${bm25Query ? `<pre class="rag-debug-fts-query">${esc(bm25Query)}</pre>` : ''}
      ${body}
    </details>
  `;
}

function renderRagTraceSummary(trace) {
  const requested = Number(trace.requested_top_k || 0);
  const retrieved = Number(trace.retrieved_count || 0);
  const included = Number(trace.included_count || 0);
  const compacted = Number(trace.compacted_count || 0);
  const omitted = Number(trace.omitted_count || 0);
  const clipped = Number(trace.clipped_count || 0);
  const chars = Number(trace.context_chars || 0);
  const budget = Number(trace.context_docs_budget || 0);
  const upstreamBudgetApplied = trace.upstream_prompt_budget_applied === true;
  const upstreamPromptBytes = Number(trace.upstream_prompt_estimated_bytes || 0);
  const upstreamPromptBudget = Number(trace.upstream_prompt_budget_bytes || 0);
  const historyCompactionApplied = trace.history_compaction_applied === true;
  const historyOriginalCount = Number(trace.history_compaction_original_message_count || 0);
  const historyPreservedCount = Number(trace.history_compaction_preserved_message_count || 0);
  const historySummaryChars = Number(trace.history_compaction_summary_chars || 0);
  const largeStreamMode = String(trace.large_rag_stream_mode || '').trim();
  const strategy = String(trace.compaction_strategy || '');
  const targetChars = Number(trace.compaction_target_chars || 0);
  const omittedHits = Array.isArray(trace.omitted_hits) ? trace.omitted_hits : [];
  const timings = trace.timings && typeof trace.timings === 'object' ? trace.timings : {};
  const hasTiming = (key) => Object.prototype.hasOwnProperty.call(timings, key);
  const firstTiming = (...keys) => {
    for (const key of keys) {
      if (hasTiming(key)) {
        const value = Number(timings[key]);
        return { found: true, value: Number.isFinite(value) ? value : 0 };
      }
    }
    return { found: false, value: 0 };
  };
  const timingLabel = (label, timing) => timing.found ? `${label} ${formatNumber(timing.value)}ms` : '';
  const totalMs = firstTiming('provider_worker_total_ms', 'total_ms');
  const preSearchMs = firstTiming('pre_search_ms');
  const searchMs = firstTiming('search_ms', 'search_total_ms');
  const mcpSearchMs = firstTiming('mcp_search_ms');
  const postSearchMs = firstTiming('post_search_ms');
  const bm25Ms = firstTiming('search_bm25_ms');
  const ftsMs = firstTiming('search_fts_ms');
  const semanticMs = firstTiming('search_semantic_ms');
  const rerankMs = firstTiming('search_rerank_ms');
  const mapMs = firstTiming('map_docs_ms');
  const budgetMs = firstTiming('adaptive_budget_ms');
  const packMs = firstTiming('context_pack_ms');
  const compactMs = firstTiming('compaction_ms');
  const repackMs = firstTiming('context_repack_ms');
  const traceMs = firstTiming('trace_finalize_ms');
  const injectMs = firstTiming('inject_ms');
  const workerOverheadMs = firstTiming('provider_worker_overhead_ms');
  const mcpRetrieved = Number(trace?.mcp_search?.retrieved_count || 0);
  const mcpState = mcpSearchStateLabel(trace);
  const summary = [
    requested ? `통합 근거 ${formatNumber(requested)} 요청` : '통합 근거',
    `검색 ${formatNumber(retrieved)}`,
    mcpRetrieved ? `MCP ${formatNumber(mcpRetrieved)}` : '',
    mcpState,
    `포함 ${formatNumber(included)}`,
    timingLabel('전체', totalMs),
    timingLabel('검색전', preSearchMs),
    timingLabel('검색', searchMs),
    timingLabel(mcpState || 'MCP', mcpSearchMs),
    timingLabel('검색후', postSearchMs),
    timingLabel('BM25', bm25Ms),
    timingLabel('FTS', ftsMs),
    timingLabel('Vector', semanticMs),
    timingLabel('Rerank', rerankMs),
    timingLabel('Map', mapMs),
    timingLabel('Budget', budgetMs),
    timingLabel('Pack', packMs),
    timingLabel('Compact', compactMs),
    timingLabel('Repack', repackMs),
    timingLabel('Trace', traceMs),
    timingLabel('Inject', injectMs),
    timingLabel('Worker', workerOverheadMs),
    upstreamBudgetApplied ? 'upstream budget applied' : '',
    upstreamPromptBytes ? `upstream ${formatBytesCompact(upstreamPromptBytes)}${upstreamPromptBudget ? ` / ${formatBytesCompact(upstreamPromptBudget)}` : ''}` : '',
    historyCompactionApplied ? `history compact ${formatNumber(historyPreservedCount)} / ${formatNumber(historyOriginalCount)}${historySummaryChars ? ` ${formatCharsCompact(historySummaryChars)}` : ''}` : '',
    largeStreamMode ? `stream ${largeStreamMode}` : '',
    compacted ? `compact ${formatNumber(compacted)}${strategy === 'balanced_all' ? ' 균등' : ''}${targetChars ? ` ${formatNumber(targetChars)}자` : ''}` : '',
    clipped ? `clip ${formatNumber(clipped)}` : '',
    omitted ? `누락 ${formatNumber(omitted)}` : '',
    chars ? `${formatCharsCompact(chars)} / ${formatCharsCompact(budget)}` : ''
  ].filter(Boolean).join(' · ');
  const omittedHtml = omittedHits.length
    ? `<ul class="rag-debug-omitted">${omittedHits.slice(0, 6).map((row) => {
        const title = String(row?.title || row?.source_uri || 'Wiki').trim();
        const reason = String(row?.reason || 'context_budget').trim();
        const score = Number(row?.score || 0);
        return `<li>${esc(title)}<span>${esc(`${reason}${score ? ` · score ${score.toFixed(2)}` : ''}`)}</span></li>`;
      }).join('')}</ul>`
    : '';
  return `
    <div class="rag-debug-trace">
      <strong>${esc(summary)}</strong>
      ${omittedHtml}
    </div>
  `;
}

function ragTraceCompactionNoticeKey(trace) {
  if (!trace || typeof trace !== 'object') return '';
  const upstreamApplied = trace.upstream_prompt_budget_applied === true;
  const historyApplied = trace.history_compaction_applied === true;
  if (!upstreamApplied && !historyApplied) return '';
  return [
    upstreamApplied ? 'upstream' : '',
    historyApplied ? 'history' : '',
    Number(trace.upstream_prompt_original_estimated_bytes || 0),
    Number(trace.upstream_prompt_estimated_bytes || 0),
    Number(trace.history_compaction_summary_chars || 0)
  ].join(':');
}

function maybeShowRagCompactionNotice(trace) {
  const key = ragTraceCompactionNoticeKey(trace);
  if (!key || key === lastRagCompactionNoticeKey) return;
  lastRagCompactionNoticeKey = key;
  const historyApplied = trace.history_compaction_applied === true;
  const upstreamApplied = trace.upstream_prompt_budget_applied === true;
  if (historyApplied && upstreamApplied) {
    showChatNotice('요청이 커서 RAG 문서와 이전 대화를 압축해 보냈습니다.', 'warning');
    return;
  }
  if (historyApplied) {
    showChatNotice('요청이 커서 이전 대화를 압축해 보냈습니다.', 'warning');
    return;
  }
  showChatNotice('요청이 커서 RAG 문서를 압축해 보냈습니다.', 'warning');
}

function applyRagTraceToDebug(ragTrace) {
  if (!ragTrace || typeof ragTrace !== 'object') return;
  maybeShowRagCompactionNotice(ragTrace);
  if (!state.ragSearchDebug || typeof state.ragSearchDebug !== 'object') return;
  state.ragSearchDebug = {
    ...state.ragSearchDebug,
    ragTrace
  };
  renderStatusSummary();
}

function renderStatusSummary() {
  const summary = state.status
    ? {
        ...state.status,
        chat: {
          status: currentChatStatusLabel(),
          thread_id: state.threadId,
          rag_enabled: Boolean(state.ragEnabled),
          agentic_enabled: Boolean(state.agenticEnabled),
          stream: state.stream,
          request_id: state.activeChatRequestId || undefined,
          rag_search_debug: state.ragSearchDebug || undefined
        }
      }
    : {
        chat: {
          status: currentChatStatusLabel(),
          thread_id: state.threadId,
          rag_enabled: Boolean(state.ragEnabled),
          agentic_enabled: Boolean(state.agenticEnabled),
          stream: state.stream,
          request_id: state.activeChatRequestId || undefined,
          rag_search_debug: state.ragSearchDebug || undefined
        }
      };
  const text = JSON.stringify(summary, null, 2);
  const modelMeta = findModelRecord(state.model);
  const modelLabel = String(modelMeta?.label || modelMeta?.id || state.model || 'Model').trim() || 'Model';
  const presetKey = currentSessionPresetKey();
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || '사용자 설정';
  const currentThread = currentThreadRecord();
  const messageCount = Array.isArray(currentThread?.messages) ? currentThread.messages.length : Array.isArray(state.messages) ? state.messages.length : 0;
  const upstream = state.status?.upstream || {};
  const upstreamReady = Boolean(String(upstream.appliedBaseUrl || '').trim());
  const providerHost = state.status ? state.status.providerHost + ':' + state.status.providerPort : '연결 대기 중';
  const wikiPageCount = wikiStatCount('byLayer', 'wiki');
  const rawSourceCount = wikiStatCount('byLayer', 'raw');
  const activeJobs = activeJobCount();
  const chatStatus = currentChatStatusLabel();
  const chatTone = chatStatusTone();
  const statusPills = [
    workspaceStatusPillHtml('대화 상태', chatStatus, chatTone),
    workspaceStatusPillHtml('모델', modelLabel, ''),
    workspaceStatusPillHtml('프리셋', presetLabel, ''),
    workspaceStatusPillHtml('검색', workspaceRagModeLabel(), workspaceRagTone()),
    workspaceStatusPillHtml('스트리밍', state.stream ? '켜짐' : '꺼짐', state.stream ? 'good' : 'muted')
  ].join('');
  const signalCards = [
    workspaceSignalCardHtml('Upstream 연결', upstreamReady ? '연결됨' : '연결 대기', providerHost, upstreamReady ? 'good' : 'warning'),
    workspaceSignalCardHtml('Wiki 문서', formatNumber(wikiPageCount), '원본 ' + formatNumber(rawSourceCount) + '개', ''),
    workspaceSignalCardHtml('현재 대화', currentThreadTitle(), formatNumber(messageCount) + '개 메시지', ''),
    workspaceSignalCardHtml('진행 중 작업', formatNumber(activeJobs), activeJobs ? '백그라운드 실행 중' : '대기 중인 작업 없음', activeJobs ? 'warning' : 'good')
  ].join('');

  const conversationThreadLabel = document.getElementById('conversationThreadLabel');
  if (conversationThreadLabel) {
    conversationThreadLabel.textContent = currentThreadTitle() + ' · ' + formatNumber(messageCount) + '개 메시지';
  }

  const conversationStatusStrip = document.getElementById('conversationStatusStrip');
  if (conversationStatusStrip) {
    conversationStatusStrip.innerHTML = [
      workspaceStatusPillHtml('상태', chatStatus, chatTone),
      workspaceStatusPillHtml('모델', modelLabel, ''),
      workspaceStatusPillHtml('검색 범위', workspaceRetrievalLabel(), workspaceRagTone())
    ].join('');
  }

  const workspaceStatus = document.getElementById('workspaceStatusSummary');
  if (workspaceStatus) {
    workspaceStatus.innerHTML = '\n' +
      '<div class="workspace-status-current ' + chatTone + '">' +
        '<div class="workspace-status-copy">' +
          '<span class="workspace-status-kicker">현재 상태</span>' +
          '<strong class="workspace-status-title">' + esc(chatStatus) + '</strong>' +
          '<p class="workspace-status-detail">' + esc(chatStatusDetail()) + '</p>' +
        '</div>' +
        '<span class="pill ' + (chatTone === 'neutral' ? 'subtle' : chatTone) + '">' + esc(upstreamReady ? '연결 정보 있음' : '연결 정보 없음') + '</span>' +
      '</div>' +
      '<div class="workspace-status-pill-row">' + statusPills + '</div>' +
      '<div class="workspace-signal-grid">' + signalCards + '</div>' +
      renderRagSearchDebugDetails() +
      '<details class="details-block workspace-status-details"><summary>원본 상태</summary><pre class="compact-pre workspace-raw-pre">' + esc(text) + '</pre></details>';
  }

  const workspaceStatusPill = document.getElementById('workspaceStatusCollapsedPill');
  if (workspaceStatusPill) {
    workspaceStatusPill.textContent = chatStatus;
    workspaceStatusPill.className = 'pill ' + (chatTone === 'neutral' ? 'subtle' : chatTone);
  }

  const opsStatusSummary = document.getElementById('opsStatusSummary');
  if (opsStatusSummary) {
    opsStatusSummary.textContent = text;
  }
}

function syncWorkspaceStatusPanel() {
  const panel = document.getElementById('workspaceStatusPanel');
  const body = document.getElementById('workspaceStatusBody');
  const button = document.getElementById('toggleWorkspaceStatusBtn');
  if (!panel || !body || !button) return;

  const expanded = Boolean(state.workspaceStatusExpanded);
  panel.classList.toggle('collapsed', !expanded);
  body.hidden = !expanded;
  button.textContent = expanded ? '접기' : '펼치기';
  button.setAttribute('aria-expanded', String(expanded));
}

function syncChatComposerState() {
  const promptEl = workspacePromptElement();
  const sendBtn = document.getElementById('sendChatBtn');
  const clearBtn = document.getElementById('clearChatPromptBtn');
  const copyBtn = document.getElementById('workspaceCopyResultBtn');
  const saveBtn = document.getElementById('workspaceSaveResultBtn');
  const cancelBtn = document.getElementById('workspaceCancelBtn');
  const metaEl = document.getElementById('workspaceComposerMeta');
  const composerLabel = document.getElementById('workspaceComposerLabel');

  renderChatAttachmentPreview();

  if (promptEl) {
    if (promptEl.value !== state.chatDraft) promptEl.value = state.chatDraft;
    promptEl.disabled = false;
    promptEl.readOnly = false;
    promptEl.setAttribute('aria-busy', String(Boolean(state.sending)));
    promptEl.placeholder = state.sending
      ? '응답 생성 중입니다. 다음 메시지를 미리 입력할 수 있습니다. 전송은 응답 완료 후 가능합니다.'
      : '메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈';
  }

  const attachmentPending = Number(state.chatAttachmentPendingCount || 0) > 0;

  if (clearBtn) {
    clearBtn.disabled = state.sending || attachmentPending;
  }

  if (sendBtn) {
    sendBtn.textContent = state.cancelingChat ? '중지 중...' : state.sending ? '중지' : attachmentPending ? '첨부 처리 중...' : '보내기';
    sendBtn.classList.toggle('danger', state.sending);
    sendBtn.disabled = state.cancelingChat || (!state.sending && attachmentPending);
  }
  if (copyBtn) {
    copyBtn.classList.add('hidden');
    copyBtn.disabled = true;
  }
  if (saveBtn) {
    saveBtn.classList.add('hidden');
    saveBtn.disabled = true;
  }
  if (cancelBtn) {
    cancelBtn.classList.add('hidden');
    cancelBtn.disabled = true;
    cancelBtn.classList.remove('danger');
  }
  if (metaEl) {
    metaEl.textContent = state.sending ? '응답 중에도 다음 메시지를 작성할 수 있습니다.' : '';
  }
  if (composerLabel) {
    composerLabel.textContent = '질문';
  }

  resizeWorkspacePrompt();
  renderStatusSummary();
}

function parseAssistantFromCompletion(output) {
  const message = output?.body?.choices?.[0]?.message || {};
  const content = message.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

function parseAssistantFromSse(sse) {
  if (!sse) return '';
  const lines = String(sse).split('\n');
  let out = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const parsed = JSON.parse(payload);
      const streamDelta = parsed?.choices?.[0]?.delta;
      const delta = typeof streamDelta?.content === 'string' ? streamDelta.content : '';
      if (typeof delta === 'string') out += delta;
    } catch {
      // Ignore malformed SSE frames in debug preview.
    }
  }
  return out.trim();
}

function parseTags(value) {
  return parseDelimitedValues(value, 32);
}

function parseDelimitedValues(value, limit = 32) {
  const max = Math.max(1, Number(limit || 0) || 32);
  const raw = Array.isArray(value) ? value.join(',') : String(value || '');
  return [...new Set(
    raw
      .split(/[,\n]/)
      .map((part) => part.trim())
      .filter(Boolean)
  )].slice(0, max);
}

function serializeDelimitedValues(values, limit = 32) {
  return parseDelimitedValues(values, limit).join(', ');
}

function compactConversationText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function appendReadableTextChunk(previous, chunk) {
  const before = String(previous || '');
  const next = String(chunk || '');
  if (!before || !next) return `${before}${next}`;
  if (/\s$/.test(before) || /^\s/.test(next)) return `${before}${next}`;
  const last = before.slice(-1);
  const first = next[0];
  if (/[,.;:!?)}\]%]/.test(first)) return `${before}${next}`;
  if (/[(\[{]$/.test(last)) return `${before}${next}`;
  if (/[A-Za-z0-9_]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) return `${before}${next}`;
  return `${before} ${next}`;
}

function appendAgenticReasoningChunk(previous, chunk) {
  const before = String(previous || '');
  const next = String(chunk || '');
  if (!before || !next) return `${before}${next}`;
  if (/\s$/.test(before) || /^\s/.test(next)) return `${before}${next}`;
  const last = before.slice(-1);
  const first = next[0];
  if (/[,.;:!?)}\]%]/.test(first)) return `${before}${next}`;
  if (/[(\[{]$/.test(last)) return `${before}${next}`;
  if (/[A-Za-z0-9_]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) return `${before}${next}`;
  if (/[\u3131-\uD79D]$/.test(last) && /^[\u3131-\uD79D]/.test(first)) return `${before}${next}`;
  if (/`$/.test(last) || /^`/.test(first)) return `${before} ${next}`;
  if ((/[\u3131-\uD79D]$/.test(last) && /^[A-Za-z0-9_]/.test(first)) || (/[A-Za-z0-9_]$/.test(last) && /^[\u3131-\uD79D]/.test(first))) {
    return `${before} ${next}`;
  }
  return appendReadableTextChunk(before, next);
}

function normalizeAgenticAssistantDisplayText(text, options: any = {}) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return '';
  let display = raw.replace(/^(?:[ \t]*\n)+/, '');
  const trailingMatch = display.match(/[ \t]*(?:\n[ \t]*)+$/);
  if (trailingMatch) {
    const trailing = trailingMatch[0];
    const newlineCount = (trailing.match(/\n/g) || []).length;
    const maxTrailingNewlines = Math.max(0, Number(options.maxTrailingNewlines ?? 2) || 0);
    const keep = Math.min(newlineCount, maxTrailingNewlines);
    display = `${display.slice(0, display.length - trailing.length).replace(/[ \t]+$/, '')}${'\n'.repeat(keep)}`;
  }
  if (options.preserveTrailingInlineSpace !== true) {
    display = display.replace(/[ \t]+$/, '');
  }
  return display;
}

function clipConversationText(text, maxChars) {
  const normalized = compactConversationText(text);
  const safeMax = Math.max(1, Number(maxChars || 0));
  if (!normalized || normalized.length <= safeMax) return normalized;
  if (safeMax <= 1) return normalized.slice(0, safeMax);
  return `${normalized.slice(0, safeMax - 1).trimEnd()}…`;
}

function normalizePayloadMessage(message) {
  if (!message || typeof message !== 'object') return null;
  const role = ['system', 'user', 'assistant', 'tool'].includes(message.role) ? message.role : '';
  if (!role) return null;
  const content = compactConversationText(message.content);
  if (!content) return null;
  return { role, content };
}

function currentThreadPayloadMessages(threadId = state.threadId) {
  return [
    ...(Array.isArray(state.messages) ? state.messages : []),
    ...visiblePendingMessages(threadId)
  ]
    .map(normalizePayloadMessage)
    .filter(Boolean);
}

function splitHistoryForCompaction(historyMessages, preserveCount = CHAT_HISTORY_COMPACTION.preserveRecentMessages) {
  const history = Array.isArray(historyMessages) ? historyMessages : [];
  const safePreserveCount = Math.max(0, Math.min(Number(preserveCount || 0), history.length));
  if (!safePreserveCount) {
    return { older: [...history], recent: [] };
  }
  return {
    older: history.slice(0, history.length - safePreserveCount),
    recent: history.slice(history.length - safePreserveCount)
  };
}

function buildCompactionSummaryMessage(messages, options = {}) {
  const rows = (Array.isArray(messages) ? messages : [])
    .map(normalizePayloadMessage)
    .filter(Boolean);
  if (!rows.length) return null;

  const maxChars = Math.max(400, Number(options.maxChars || CHAT_HISTORY_COMPACTION.fullSummaryChars));
  const perMessageChars = Math.max(80, Number(options.perMessageChars || CHAT_HISTORY_COMPACTION.fullPerMessageChars));
  const preserveRecent = Boolean(options.preserveRecent);
  const intro = preserveRecent
    ? workspacePromptResources.historyCompactionSummaryRecent
    : workspacePromptResources.historyCompactionSummaryFull;

  let remaining = Math.max(0, maxChars - intro.length - 2);
  const lines = [];

  for (let index = 0; index < rows.length; index += 1) {
    if (remaining < 32) break;
    const row = rows[index];
    const roleLabel = row.role === 'user' ? 'User' : row.role === 'assistant' ? 'Assistant' : 'System';
    const prefix = `${index + 1}. ${roleLabel}: `;
    const clipped = clipConversationText(row.content, Math.min(perMessageChars, Math.max(48, remaining - prefix.length)));
    if (!clipped) continue;
    const line = `${prefix}${clipped}`;
    if (line.length > remaining) break;
    lines.push(line);
    remaining -= line.length + 1;
  }

  const content = lines.length ? [intro, '', ...lines].filter((line) => line !== '').join('\n') : intro;
  const trimmed = String(content || '').trim();
  if (!trimmed) return null;
  return { role: 'system', content: trimmed.slice(0, maxChars) };
}

function buildChatAttempts(currentText, attachments = [], historyMessages = null) {
  const text = String(currentText || '').trim();
  const currentUser = { role: 'user', content: buildUserMessageContent(text, attachments) };
  const history = Array.isArray(historyMessages) ? historyMessages : currentThreadPayloadMessages();
  const attempts = [
    {
      key: 'raw',
      notice: '',
      messages: [...history, currentUser]
    }
  ];

  if (!history.length) {
    return attempts;
  }

  const { older, recent } = splitHistoryForCompaction(history);
  if (older.length) {
    const partialSummary = buildCompactionSummaryMessage(older, {
      preserveRecent: true,
      maxChars: CHAT_HISTORY_COMPACTION.partialSummaryChars,
      perMessageChars: CHAT_HISTORY_COMPACTION.partialPerMessageChars
    });
    if (partialSummary) {
      attempts.push({
        key: 'compact-older',
        notice: 'payload가 커서 이전 대화를 압축하는 중입니다. 최근 대화는 원문으로 유지합니다.',
        messages: [partialSummary, ...recent, currentUser]
      });
    }
  }

  const fullSummary = buildCompactionSummaryMessage(history, {
    preserveRecent: false,
    maxChars: CHAT_HISTORY_COMPACTION.fullSummaryChars,
    perMessageChars: CHAT_HISTORY_COMPACTION.fullPerMessageChars
  });
  if (fullSummary) {
    attempts.push({
      key: 'compact-all',
      notice: older.length ? 'payload가 계속 커서 이전 대화 전체를 압축하는 중입니다.' : 'payload가 커서 이전 대화 전체를 압축하는 중입니다.',
      messages: [fullSummary, currentUser]
    });
  }

  return attempts;
}

function isPayloadTooLargeResponse(output) {
  const status = Number(output?.status || 0);
  if (![400, 413].includes(status)) return false;
  const code = String(output?.body?.error?.code || '').trim().toLowerCase();
  const message = String(output?.body?.error?.message || '').trim().toLowerCase();
  const contextTooLarge =
    message.includes('available context size') ||
    message.includes('context length') ||
    message.includes('context window') ||
    message.includes('context size') ||
    message.includes('too many tokens') ||
    message.includes('token limit') ||
    message.includes('prompt is too long') ||
    (message.includes('request') && message.includes('tokens') && message.includes('exceeds'));
  return (
    code === 'request_too_large' ||
    code.includes('too_large') ||
    code.includes('context') ||
    code.includes('token') ||
    contextTooLarge ||
    message.includes('request entity too large') ||
    message.includes('payload too large') ||
    (message.includes('payload') && message.includes('large'))
  );
}

function parseContextCapacityError(output) {
  const status = Number(output?.status || 0);
  if (![400, 413].includes(status)) return null;
  const message = String(output?.body?.error?.message || output?.body?.message || '').trim();
  if (!message) return null;
  const requestedMatch = message.match(/request\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i);
  const availableMatch =
    message.match(/available\s+context\s+size\s*\(\s*([0-9][0-9,]*)\s*tokens?\s*\)/i) ||
    message.match(/(?:context\s+(?:size|window|length)|token\s+limit)[^0-9]{0,40}([0-9][0-9,]*)\s*tokens?/i);
  const requestedTokens = requestedMatch ? Number(requestedMatch[1].replace(/,/g, '')) : 0;
  const availableTokens = availableMatch ? Number(availableMatch[1].replace(/,/g, '')) : 0;
  return {
    status,
    message,
    requested_tokens: Number.isFinite(requestedTokens) ? requestedTokens : 0,
    available_context_tokens: Number.isFinite(availableTokens) ? availableTokens : 0
  };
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

function ensurePositiveInt(raw, label, fallback, min = 1) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }
  return value;
}

function ensureUnitNumber(raw, label, fallback) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${label} 값이 올바르지 않습니다.`);
  }
  return value;
}

function previewPositiveInt(raw, fallback, min = 1) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.floor(value);
}

function previewUnitNumber(raw, fallback) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) return fallback;
  return value;
}

function normalizeSessionTuningValue(raw, fallback, min = 1, max = 50) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.min(max, Math.floor(value));
}

function currentConfig() {
  return deepClone(state.configSnapshot?.saved || state.configSnapshot?.applied || {});
}

function adminApiPathDefaults() {
  return state.configSnapshot?.defaults?.apiPaths || state.configSnapshot?.applied?.apiPaths || state.configSnapshot?.saved?.apiPaths || {};
}

function adminApiPaths(config) {
  return { ...adminApiPathDefaults(), ...((config && config.apiPaths) || {}) };
}

function readAdminApiPath(id, key) {
  const el = document.getElementById(id);
  return (el ? el.value.trim() : '') || adminApiPathDefaults()[key] || '';
}

function buildAdminApiPathsFromForm() {
  return {
    providerModelsPath: readAdminApiPath('adminProviderModelsPath', 'providerModelsPath'),
    providerChatCompletionsPath: readAdminApiPath('adminProviderChatCompletionsPath', 'providerChatCompletionsPath'),
    providerWikiDocsPath: readAdminApiPath('adminProviderWikiDocsPath', 'providerWikiDocsPath'),
    providerWikiQueryPath: readAdminApiPath('adminProviderWikiQueryPath', 'providerWikiQueryPath'),
    upstreamModelCatalogPath: readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath'),
    upstreamChatCompletionsPath: readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath')
  };
}

function currentProfileId() {
  return String(state.configSnapshot?.saved?.upstream?.profileId || state.configSnapshot?.applied?.upstream?.profileId || 'default');
}

function isoToMs(value) {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function safeDateLabel(value) {
  return formatTime(isoToMs(value));
}

function isKnowledgeStackMode() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 980px), (max-width: 1080px) and (orientation: portrait)').matches);
  } catch {
    return false;
  }
}

function setKnowledgeMobilePane(pane) {
  state.knowledgeMobilePane = pane === 'detail' ? 'detail' : 'list';
}

function currentKnowledgeMobilePane(hasSelection) {
  if (!isKnowledgeStackMode()) return 'split';
  if (!hasSelection) return 'list';
  return state.knowledgeMobilePane === 'detail' ? 'detail' : 'list';
}

function chipFieldKindForId(id) {
  const value = String(id || '');
  return value.toLowerCase().includes('tag') ? 'tag' : 'symbol';
}

function chipFieldPrefix(kind) {
  return kind === 'tag' ? '#' : '';
}

function chipFieldLimitForId(id) {
  return chipFieldKindForId(id) === 'tag' ? 32 : 48;
}

function chipFieldValuesFromId(id, value) {
  return parseDelimitedValues(value, chipFieldLimitForId(id));
}

function renderChipItemsHtml(targetId, values, options = {}) {
  const rows = chipFieldValuesFromId(targetId, values);
  const kind = options.kind || chipFieldKindForId(targetId);
  const emptyText = String(options.emptyText || (kind === 'tag' ? '태그를 추가하세요' : '심볼을 추가하세요')).trim();
  if (!rows.length) {
    return `<span class="knowledge-chip-placeholder">${esc(emptyText)}</span>`;
  }
  const prefix = chipFieldPrefix(kind);
  return rows
    .map((value) => `
      <button type="button" class="knowledge-chip" data-chip-remove="${escAttr(targetId)}" data-chip-value="${escAttr(value)}">
        <span>${esc(`${prefix}${value}`)}</span>
        <span aria-hidden="true">×</span>
      </button>
    `)
    .join('');
}

function renderKnowledgeMobileBackButton() {
  return `
    <button type="button" class="secondary slim-btn knowledge-mobile-back" data-knowledge-mobile-back>
      목록으로
    </button>
  `;
}

function escAttr(value) {
  return esc(value).replaceAll('`', '&#96;');
}

function normalizeChatImageMime(value) {
  const mime = String(value || '').trim().toLowerCase();
  if (mime === 'image/jpg') return 'image/jpeg';
  return CHAT_IMAGE_MIME_TYPES.has(mime) ? mime : '';
}

function chatFileBaseName(value) {
  return String(value || '').trim().split(/[\\/]/).pop() || '';
}

function chatFileExtension(value) {
  const name = chatFileBaseName(value).toLowerCase();
  if (CHAT_TEXT_FILENAMES.has(name)) return name;
  const index = name.lastIndexOf('.');
  return index >= 0 ? name.slice(index) : '';
}

function normalizeChatTextMime(type, name = '') {
  const mime = String(type || '').trim().toLowerCase();
  if (mime.startsWith('text/')) return mime;
  if (CHAT_TEXT_MIME_TYPES.has(mime)) return mime;
  const ext = chatFileExtension(name);
  if (!CHAT_TEXT_EXTENSIONS.has(ext) && !CHAT_TEXT_FILENAMES.has(ext)) return '';
  if (ext === '.css') return 'text/css';
  if (ext === '.csv') return 'text/csv';
  if (ext === '.htm' || ext === '.html') return 'text/html';
  if (ext === '.js' || ext === '.jsx') return 'text/javascript';
  if (ext === '.json' || ext === '.jsonl') return 'application/json';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown';
  if (ext === '.ts' || ext === '.tsx') return 'application/typescript';
  if (ext === '.tsv') return 'text/tab-separated-values';
  if (ext === '.xml') return 'text/xml';
  if (ext === '.yaml' || ext === '.yml') return 'text/yaml';
  return 'text/plain';
}

function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result instanceof ArrayBuffer ? reader.result : new ArrayBuffer(0));
    reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
    reader.readAsArrayBuffer(file);
  });
}

function isProbablyBinaryBuffer(buffer) {
  const bytes = new Uint8Array(buffer || new ArrayBuffer(0));
  if (!bytes.length) return false;
  let control = 0;
  const sampleLength = Math.min(bytes.length, 4096);
  for (let index = 0; index < sampleLength; index += 1) {
    const byte = bytes[index];
    if (byte === 0) return true;
    if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 12 && byte !== 13) {
      control += 1;
    }
  }
  return control / sampleLength > 0.05;
}

function dataUrlByteSize(dataUrl) {
  const payload = String(dataUrl || '').split(',')[1] || '';
  if (!payload) return 0;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다.'));
    reader.readAsDataURL(file);
  });
}

function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 불러오지 못했습니다.'));
    img.src = dataUrl;
  });
}

function scaledImageSize(width, height, maxEdge) {
  const safeWidth = Math.max(1, Number(width || 0));
  const safeHeight = Math.max(1, Number(height || 0));
  const longest = Math.max(safeWidth, safeHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale))
  };
}

function drawImageToCanvas(image, maxEdge) {
  const sourceWidth = Number(image?.naturalWidth || image?.width || 0);
  const sourceHeight = Number(image?.naturalHeight || image?.height || 0);
  if (!sourceWidth || !sourceHeight) {
    throw new Error('이미지 크기를 확인하지 못했습니다.');
  }
  const size = scaledImageSize(sourceWidth, sourceHeight, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('이미지 캔버스를 만들지 못했습니다.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.drawImage(image, 0, 0, size.width, size.height);
  return canvas;
}

function jpegDataUrlUnderLimit(canvas, maxBytes) {
  let quality = 0.88;
  let best = canvas.toDataURL('image/jpeg', quality);
  while (quality > 0.5 && dataUrlByteSize(best) > maxBytes) {
    quality -= 0.08;
    best = canvas.toDataURL('image/jpeg', quality);
  }
  return best;
}

function renderImageDataUrl(image, options = {}) {
  const maxBytes = Number(options.maxBytes || CHAT_IMAGE_MAX_OUTPUT_BYTES);
  let maxEdge = Number(options.maxEdge || CHAT_IMAGE_MAX_EDGE);
  let last = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const canvas = drawImageToCanvas(image, maxEdge);
    const dataUrl = jpegDataUrlUnderLimit(canvas, maxBytes);
    last = {
      dataUrl,
      mime: 'image/jpeg',
      width: canvas.width,
      height: canvas.height,
      size: dataUrlByteSize(dataUrl)
    };
    if (last.size <= maxBytes || maxEdge <= 640) return last;
    maxEdge = Math.max(640, Math.round(maxEdge * 0.82));
  }
  return last;
}

async function prepareChatImageAttachment(file) {
  let mime = normalizeChatImageMime(file?.type);
  if (!mime) {
    const ext = String(file?.name || '').trim().toLowerCase().split('.').pop();
    mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : '';
  }
  if (!mime) {
    throw new Error(`${file?.name || 'image'}: PNG, JPG, WEBP 이미지만 첨부할 수 있습니다.`);
  }
  if (Number(file?.size || 0) > CHAT_IMAGE_MAX_SOURCE_BYTES) {
    throw new Error(`${file.name}: ${CHAT_IMAGE_MAX_SOURCE_BYTES / BYTES_PER_MB}MB 이하 이미지만 첨부할 수 있습니다.`);
  }
  const sourceDataUrl = await readFileAsDataUrl(file);
  const image = await loadImageFromDataUrl(sourceDataUrl);
  const main = renderImageDataUrl(image, {
    maxEdge: CHAT_IMAGE_MAX_EDGE,
    maxBytes: CHAT_IMAGE_MAX_OUTPUT_BYTES
  });
  const thumb = renderImageDataUrl(image, {
    maxEdge: CHAT_IMAGE_THUMB_MAX_EDGE,
    maxBytes: 96 * 1024
  });
  return {
    name: String(file.name || 'image.jpg'),
    mime: main.mime,
    width: main.width,
    height: main.height,
    size: main.size,
    dataUrl: main.dataUrl,
    thumbnailDataUrl: thumb.dataUrl
  };
}

function chatAttachmentMetadata(attachment) {
  const kind = String(attachment?.kind || '').trim().toLowerCase() === 'text' ? 'text' : 'image';
  return {
    kind,
    id: String(attachment?.id || '').trim(),
    name: String(attachment?.name || '').trim(),
    mime: String(attachment?.mime || '').trim(),
    size: Number(attachment?.size || 0),
    width: Number(attachment?.width || 0),
    height: Number(attachment?.height || 0),
    path: String(attachment?.path || '').trim(),
    thumbnailDataUrl: kind === 'image' ? String(attachment?.thumbnailDataUrl || '').trim() : '',
    textLength: kind === 'text' ? Number(attachment?.textLength || 0) : 0,
    preview: kind === 'text' ? String(attachment?.preview || '').slice(0, CHAT_TEXT_PREVIEW_MAX_CHARS) : ''
  };
}

function chatAttachmentMetadataList(attachments = []) {
  return (Array.isArray(attachments) ? attachments : [])
    .map(chatAttachmentMetadata)
    .filter((row) => row.id || row.path || row.thumbnailDataUrl || (row.kind === 'text' && row.name && (row.textLength || row.preview)));
}

function chatAttachmentDuplicateKey(attachment) {
  const kind = String(attachment?.kind || '').trim().toLowerCase() === 'text' ? 'text' : 'image';
  if (kind !== 'image') return '';
  const id = String(attachment?.id || '').trim();
  if (id) return `image:id:${id}`;
  const attachmentPath = String(attachment?.path || '').trim();
  return attachmentPath ? `image:path:${attachmentPath}` : '';
}

function hasDuplicateChatAttachment(attachment) {
  const key = chatAttachmentDuplicateKey(attachment);
  if (!key) return false;
  return (Array.isArray(state.chatAttachments) ? state.chatAttachments : [])
    .some((row) => chatAttachmentDuplicateKey(row) === key);
}

function hasDuplicateAgenticAttachment(attachment) {
  const key = chatAttachmentDuplicateKey(attachment);
  if (!key) return false;
  return (Array.isArray(state.agenticAttachments) ? state.agenticAttachments : [])
    .some((row) => chatAttachmentDuplicateKey(row) === key);
}

function buildUserMessageContent(text, attachments = []) {
  const rows = Array.isArray(attachments) ? attachments : [];
  if (!rows.length) return text;
  const parts = [];
  const promptWithTextAttachments = buildPromptWithTextAttachments(text, rows);
  if (promptWithTextAttachments.trim()) {
    parts.push({ type: 'text', text: promptWithTextAttachments });
  }
  rows.forEach((attachment) => {
    if (String(attachment?.kind || '') === 'text') return;
    const dataUrl = String(attachment?.dataUrl || '').trim();
    if (dataUrl) {
      parts.push({ type: 'image_url', image_url: { url: dataUrl } });
    }
  });
  return parts.length ? parts : String(text || '');
}

function isChatImageFile(file) {
  if (normalizeChatImageMime(file?.type)) return true;
  const ext = chatFileExtension(file?.name);
  return ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp';
}

function isChatTextFile(file, fallbackMime = '') {
  return Boolean(normalizeChatTextMime(file?.type || fallbackMime, file?.name));
}

function chatAttachmentFileDedupKey(file) {
  const name = String(file?.name || '').trim().toLowerCase();
  const mime = normalizeChatImageMime(file?.type) || normalizeChatTextMime(file?.type, file?.name) || String(file?.type || '').trim().toLowerCase();
  const size = Number(file?.size || 0);
  return [name, mime, Number.isFinite(size) ? size : 0].join(':');
}

function chatAttachmentFileDedupKeys(file) {
  const keys = [chatAttachmentFileDedupKey(file)];
  const mime = normalizeChatImageMime(file?.type);
  const size = Number(file?.size || 0);
  if (mime) {
    keys.push(`image:${mime}:${Number.isFinite(size) ? size : 0}`);
  }
  return keys;
}

function uniqueChatClipboardFiles(files = []) {
  const seen = new Set();
  const seenFiles = new WeakSet();
  return files.filter((file) => {
    if (!file || typeof file !== 'object') return false;
    if (seenFiles.has(file)) return false;
    seenFiles.add(file);
    const keys = chatAttachmentFileDedupKeys(file);
    if (keys.some((key) => seen.has(key))) return false;
    keys.forEach((key) => seen.add(key));
    return true;
  });
}

function chatImageExtensionForMime(mime) {
  const normalized = normalizeChatImageMime(mime);
  if (normalized === 'image/png') return 'png';
  if (normalized === 'image/webp') return 'webp';
  if (normalized === 'image/jpeg') return 'jpg';
  return 'png';
}

function chatClipboardImageFile(file, fallbackMime) {
  if (!file) return null;
  if (isChatImageFile(file)) return file;
  const mime = normalizeChatImageMime(fallbackMime);
  if (!mime || typeof File !== 'function') return null;
  return new File(
    [file],
    file.name || `pasted-image.${chatImageExtensionForMime(mime)}`,
    { type: mime, lastModified: Number(file.lastModified || Date.now()) }
  );
}

function chatAttachmentFileFromClipboardItem(item) {
  if (String(item?.kind || '') !== 'file') return null;
  const file = item.getAsFile?.();
  const imageFile = chatClipboardImageFile(file, item.type);
  if (imageFile) return imageFile;
  if (file && isChatTextFile(file, item.type)) return file;
  if (!file || !normalizeChatTextMime(item?.type, 'pasted-text.txt') || typeof File !== 'function') return null;
  return new File(
    [file],
    file.name || 'pasted-text.txt',
    { type: normalizeChatTextMime(item.type, 'pasted-text.txt'), lastModified: Number(file.lastModified || Date.now()) }
  );
}

function chatAttachmentFilesFromClipboard(clipboardData) {
  const files = [];
  Array.from(clipboardData?.files || []).forEach((file) => {
    if (isChatImageFile(file) || isChatTextFile(file)) files.push(file);
  });
  Array.from(clipboardData?.items || []).forEach((item) => {
    const file = chatAttachmentFileFromClipboardItem(item);
    if (file) files.push(file);
  });
  return uniqueChatClipboardFiles(files);
}

async function addChatAttachmentFiles(fileList) {
  if (state.sending) return;
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  const current = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
  const room = Math.max(0, CHAT_ATTACHMENT_MAX_COUNT - current.length);
  if (!room) {
    showChatNotice(`첨부는 최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지 가능합니다.`, 'warning');
    return;
  }
  let added = 0;
  state.chatAttachmentPendingCount = Math.max(0, Number(state.chatAttachmentPendingCount || 0)) + 1;
  syncChatComposerState();
  try {
    for (const file of files.slice(0, room)) {
      try {
        if ((Array.isArray(state.chatAttachments) ? state.chatAttachments : []).length >= CHAT_ATTACHMENT_MAX_COUNT) break;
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
          if (hasDuplicateChatAttachment(nextAttachment)) continue;
          if (state.chatAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          state.chatAttachments.push(nextAttachment);
        } else {
          const prepared = await prepareChatTextAttachment(file);
          if (state.chatAttachments.length >= CHAT_ATTACHMENT_MAX_COUNT) break;
          state.chatAttachments.push({
            ...chatAttachmentMetadata(prepared),
            text: prepared.text,
            clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
          });
        }
        added += 1;
        renderChatAttachmentPreview();
        syncChatComposerState();
        await nextPaintFrame();
      } catch (err) {
        showChatNotice(err.message || '첨부에 실패했습니다.', 'danger');
      }
    }
  } finally {
    state.chatAttachmentPendingCount = Math.max(0, Number(state.chatAttachmentPendingCount || 0) - 1);
    syncChatComposerState();
  }
  if (files.length > room) {
    showChatNotice(`최대 ${CHAT_ATTACHMENT_MAX_COUNT}개까지만 첨부했습니다.`, 'warning');
  } else if (added) {
    showChatNotice(`첨부 ${added}개를 추가했습니다.`, 'neutral');
  }
}

function removeChatAttachment(clientId) {
  const id = String(clientId || '').trim();
  state.chatAttachments = (Array.isArray(state.chatAttachments) ? state.chatAttachments : [])
    .filter((row) => String(row?.clientId || row?.id || '') !== id);
  renderChatAttachmentPreview();
  syncChatComposerState();
}

function renderChatAttachmentPreview() {
  const host = document.getElementById('chatAttachmentPreview');
  const attachBtn = document.getElementById('attachChatImageBtn');
  const attachments = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
  if (attachBtn) {
    attachBtn.disabled = state.sending || Number(state.chatAttachmentPendingCount || 0) > 0 || attachments.length >= CHAT_ATTACHMENT_MAX_COUNT;
    attachBtn.classList.toggle('hidden', false);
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
    const size = kind === 'text'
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
          <span class="chat-attachment-size">${esc(size || attachment.mime || kind)}</span>
        </figcaption>
        <button type="button" class="chat-attachment-remove" data-chat-attachment-remove="${escAttr(removeId)}" aria-label="Remove attachment">×</button>
      </figure>
    `;
  }).join('');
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

function normalizeRagCitationId(value) {
  const match = String(value || '').trim().match(/^D(\d+)$/i);
  return match ? `D${Number(match[1])}` : '';
}

function usedRagCitationIds(markdown) {
  const out = new Set();
  const groups = String(markdown || '').matchAll(/\[([^\[\]\n]{1,160})\]|【([^【】\n]{1,160})】/g);
  for (const group of groups) {
    const inner = String(group[1] || group[2] || '');
    const tokens = [...inner.matchAll(/\bD\d{1,4}\b/gi)];
    if (!tokens.length) continue;
    const separatorText = inner
      .replace(/\bD\d{1,4}\b/gi, '')
      .replace(/\band\b/gi, '')
      .replace(/및|그리고|와|과/g, '')
      .replace(/[\s,;:/\\|&+·ㆍ、，.。-]+/g, '');
    if (separatorText) continue;
    tokens.forEach((token) => {
      const citationId = normalizeRagCitationId(token[0]);
      if (citationId) out.add(citationId);
    });
  }
  return out;
}

function wikiPathFromCitation(citation) {
  const sourceUri = String(citation?.source_uri || '').trim();
  if (sourceUri.startsWith('wiki:')) return sourceUri.slice(5);
  if (sourceUri) return '';
  const sectionPath = String(citation?.section_path || '').trim();
  if (sectionPath) return sectionPath;
  return '';
}

function messageRagTrace(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return metadata?.rag_trace && typeof metadata.rag_trace === 'object'
    ? metadata.rag_trace
    : message?.rag_trace && typeof message.rag_trace === 'object'
      ? message.rag_trace
      : null;
}

function messageThinkingContent(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return String(
    metadata?.reasoning_content ||
      metadata?.reasoning ||
      metadata?.thinking_content ||
      metadata?.thinking ||
      message?.reasoning_content ||
      message?.reasoning ||
      message?.thinking_content ||
      message?.thinking ||
      ''
  ).trim();
}

function messageAttachments(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return chatAttachmentMetadataList(metadata?.attachments || message?.attachments);
}

function stripDuplicateThinkingContent(content, thinking) {
  const text = String(content || '');
  const thought = String(thinking || '').trim();
  if (!thought) return text;
  const trimmedText = text.trim();
  if (trimmedText === thought) return '';
  if (trimmedText.startsWith(thought)) {
    return trimmedText.slice(thought.length).replace(/^\s+/, '');
  }
  return text;
}

function messageCitationAudit(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return metadata?.citation_audit && typeof metadata.citation_audit === 'object'
    ? metadata.citation_audit
    : message?.citation_audit && typeof message.citation_audit === 'object'
      ? message.citation_audit
      : null;
}

function messageAgenticEvents(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  const traceEvents = Array.isArray(metadata?.agentic_trace?.events) ? metadata.agentic_trace.events : [];
  const metadataEvents = Array.isArray(metadata?.agentic_events) ? metadata.agentic_events : [];
  const directEvents = Array.isArray(message?.agentic_events) ? message.agentic_events : [];
  const seen = new Set();
  return [...traceEvents, ...metadataEvents, ...directEvents].filter((event) => {
    const key = [
      String(event?.type || ''),
      String(event?.step || ''),
      String(event?.tool || ''),
      String(event?.callId || ''),
      String(event?.finishReason || ''),
      String(event?.text || event?.message || '')
    ].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 12);
}

function agenticEventErrorMessage(event) {
  if (!event || typeof event !== 'object') return '';
  const type = String(event.type || event.event || '').trim();
  if (!new Set(['runtime_error', 'runtime_retry', 'run_error', 'run_failed', 'stream_error', 'recovery_limit']).has(type)) return '';
  const output = event.output && typeof event.output === 'object' ? event.output : {};
  if (type === 'recovery_limit' && output.partialFinal === true) return '';
  return String(event.message || output.error || output.message || event.error || type).trim();
}

function agenticPreludeEventLabel(event) {
  const error = agenticEventErrorMessage(event);
  if (error) return `Agentic 오류: ${error}`;
  const type = String(event?.type || '');
  const tool = String(event?.tool || '').trim();
  const cleanLabels = {
    tool_batch_start: '도구 batch 실행',
    tool_call_delta: '도구 호출 준비',
    tool_delta: '도구 출력 수신',
    model_step: 'LLM 응답 수신',
    plan_start: '계획 작성 시작',
    plan_ready: '계획 준비 완료',
    approval_required: '승인 필요',
    approval_approving: '승인 처리 중',
    approval_rejecting: '거절 처리 중',
    approval_approved: '승인 완료',
    approval_rejected: '거절 완료',
    approval_error: '승인 오류',
    approval_continuation: '승인 후 재개 완료',
    approval_continuation_error: '승인 후 재개 오류',
    context_compression: 'context 압축',
    private_runtime_done: 'agent 실행 완료',
    recovery: '복구 재시도',
    recovery_limit: '복구 반복 중단',
    recovery_partial_final: '부분 결과 반환',
    run_start: '실행 시작',
    run_completed: '실행 완료',
    run_failed: '실행 실패',
    run_error: '실행 오류',
    run_cancel: '실행 취소',
    run_cancel_error: '실행 취소 오류',
    run_waiting_approval: '승인 대기',
    stream_error: 'stream 오류',
    workspace_selected: 'workspace 선택',
    workspace_opened: 'workspace 열기',
    workspace_open_error: 'workspace 열기 오류',
    workspace_error: 'workspace 오류',
    conversation_new: '새 대화'
  };
  if (type === 'tool_start') return `${tool || 'tool'} 실행`;
  if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
  if (type === 'section_start') return `Section 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'section_finish') return `Section 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'step_start') return `Step ${Number(event?.step || 0)} 시작`;
  if (type === 'step_finish') return `Step ${Number(event?.step || 0)} 완료`;
  if (cleanLabels[type]) return cleanLabels[type];
  if (type === 'tool_start') return `${tool || 'tool'} 실행`;
  if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
  if (type === 'plan_start') return '보고서 계획 수립';
  if (type === 'plan_ready') return '보고서 계획 완료';
  if (type === 'section_start') return `섹션 작성 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'section_finish') return `섹션 작성 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'step_start') return `step ${Number(event?.step || 0)} 시작`;
  if (type === 'step_finish') return `step ${Number(event?.step || 0)} 종료`;
  return '';
}

function agenticPrelude(message) {
  const rows = [...new Set(messageAgenticEvents(message).map(agenticPreludeEventLabel).filter(Boolean))].slice(0, 6);
  return rows.length ? `> Agentic: ${rows.join(' · ')}\n\n` : '';
}

function ragTraceTimingParts(trace) {
  const timings = trace?.timings && typeof trace.timings === 'object' ? trace.timings : {};
  const hasTiming = (key) => Object.prototype.hasOwnProperty.call(timings, key);
  const firstTiming = (...keys) => {
    for (const key of keys) {
      if (hasTiming(key)) {
        const value = Number(timings[key]);
        return { found: true, value: Number.isFinite(value) ? value : 0 };
      }
    }
    return { found: false, value: 0 };
  };
  const timingPart = (label, timing) => timing.found ? `${label} ${formatNumber(timing.value)}ms` : '';
  const mcpState = mcpSearchStateLabel(trace);
  return [
    timingPart('전체', firstTiming('provider_worker_total_ms', 'total_ms')),
    timingPart('검색전', firstTiming('pre_search_ms')),
    timingPart('검색', firstTiming('search_ms', 'search_total_ms')),
    timingPart(mcpState || 'MCP', firstTiming('mcp_search_ms')),
    timingPart('검색후', firstTiming('post_search_ms')),
    timingPart('BM25', firstTiming('search_bm25_ms')),
    timingPart('FTS', firstTiming('search_fts_ms')),
    timingPart('Vector', firstTiming('search_semantic_ms')),
    timingPart('Rerank', firstTiming('search_rerank_ms')),
    timingPart('Map', firstTiming('map_docs_ms')),
    timingPart('Budget', firstTiming('adaptive_budget_ms')),
    timingPart('Pack', firstTiming('context_pack_ms')),
    timingPart('Compact', firstTiming('compaction_ms')),
    timingPart('Repack', firstTiming('context_repack_ms')),
    timingPart('Trace', firstTiming('trace_finalize_ms')),
    timingPart('Inject', firstTiming('inject_ms')),
    timingPart('Worker', firstTiming('provider_worker_overhead_ms'))
  ].filter(Boolean);
}

function mcpSearchStateLabel(trace) {
  const mcpSearch = trace?.mcp_search && typeof trace.mcp_search === 'object' ? trace.mcp_search : {};
  const errors = Array.isArray(mcpSearch.errors) ? mcpSearch.errors : [];
  const servers = Array.isArray(mcpSearch.servers) ? mcpSearch.servers : [];
  if (errors.some((error) => /timeout/i.test(String(error || '')))) return 'MCP timeout';
  if (!servers.length) return '';
  if (servers.some((server) => server?.connection_reused !== true)) return 'MCP cold';
  return 'MCP warm';
}

function ragTracePrelude(message) {
  const trace = messageRagTrace(message);
  if (!trace || typeof trace !== 'object') return '';
  const requested = Number(trace.requested_top_k || 0);
  const retrieved = Number(trace.retrieved_count || 0);
  const included = Number(trace.included_count || 0);
  const mcpRetrieved = Number(trace?.mcp_search?.retrieved_count || 0);
  const timingParts = ragTraceTimingParts(trace);
  if (!requested && !retrieved && !included && !timingParts.length) return '';
  const parts = [
    requested ? `통합 근거 ${formatNumber(requested)} 요청` : '통합 근거',
    `검색 ${formatNumber(retrieved)}`,
    mcpRetrieved ? `MCP ${formatNumber(mcpRetrieved)}` : '',
    `포함 ${formatNumber(included)}`,
    ...timingParts
  ].filter(Boolean);
  return `> RAG 검색: ${parts.join(' · ')}\n\n`;
}

function citationAuditTimingParts(audit) {
  const timings = audit?.ragSearchTimings && typeof audit.ragSearchTimings === 'object'
    ? audit.ragSearchTimings
    : {};
  const parts = [];
  const timingPart = (key, label) => {
    if (!Object.prototype.hasOwnProperty.call(timings, key)) return;
    const value = Number(timings[key]);
    if (Number.isFinite(value) && value >= 0) parts.push(`${label} ${formatNumber(value)}ms`);
  };
  timingPart('bm25Ms', 'BM25');
  timingPart('semanticMs', 'Semantic');
  timingPart('rerankMs', 'Rerank');
  return parts;
}

function citationAuditPrelude(message) {
  const audit = messageCitationAudit(message);
  const timingParts = citationAuditTimingParts(audit);
  if (!audit?.enabled || (audit.ok && !timingParts.length)) return '';
  const parts = [];
  const missing = Number(audit.missingCitationCount || audit.uncitedFactualSentences?.length || 0);
  if (missing > 0) parts.push(`미인용 문장 ${missing}`);
  const unsupported = Array.isArray(audit.unsupportedCitationIds) ? audit.unsupportedCitationIds.filter(Boolean) : [];
  if (unsupported.length) parts.push(`미지원 ID ${unsupported.slice(0, 4).join(', ')}`);
  const used = Array.isArray(audit.usedCitationIds) ? audit.usedCitationIds.length : 0;
  const available = Array.isArray(audit.availableCitationIds) ? audit.availableCitationIds.length : 0;
  if (used || available) parts.push(`사용 ${used}/${available}`);
  parts.push(...timingParts);
  return parts.length ? `> Citation audit: ${parts.join(' · ')}\n\n` : '';
}

function buildRagCitationMap(trace, markdown) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  const usedIds = usedRagCitationIds(markdown);
  const out = {};
  for (const row of rows) {
    const citationId = normalizeRagCitationId(row?.citation_id);
    if (!citationId || !usedIds.has(citationId)) continue;
    out[citationId] = {
      citation_id: citationId,
      source_uri: String(row?.source_uri || ''),
      title: String(row?.title || ''),
      section_path: String(row?.section_path || ''),
      matched_child_id: String(row?.matched_child_id || ''),
      start_line: Number(row?.start_line || 0),
      end_line: Number(row?.end_line || 0),
      pack: String(row?.pack || ''),
      score: Number(row?.score || 0),
      source_type: String(row?.source_type || ''),
      mcp_server_id: String(row?.mcp_server_id || ''),
      mcp_server_title: String(row?.mcp_server_title || ''),
      mcp_tool_name: String(row?.mcp_tool_name || ''),
      wiki_path: wikiPathFromCitation(row)
    };
  }
  return out;
}

function buildMarkdownCitationMap(markdown) {
  const out = {};
  String(markdown || '').split(/\r?\n/).forEach((line) => {
    const citationIds = [...new Set(
      [...String(line || '').matchAll(/\bD\d{1,4}\b/gi)]
        .map((match) => normalizeRagCitationId(match[0]))
        .filter(Boolean)
    )];
    const wikiMatch = line.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
    if (!citationIds.length || !wikiMatch) return;
    const wikiPath = String(wikiMatch[1] || '').trim();
    if (!wikiPath) return;
    const lineMatch = line.match(/\bL(\d+)-(\d+)\b/i);
    citationIds.forEach((citationId) => {
      out[citationId] = {
        citation_id: citationId,
        source_uri: `wiki:${wikiPath}`,
        title: String(wikiMatch[2] || wikiPath).trim(),
        section_path: '',
        matched_child_id: '',
        start_line: lineMatch ? Number(lineMatch[1] || 0) : 0,
        end_line: lineMatch ? Number(lineMatch[2] || 0) : 0,
        pack: 'kb-generation',
        score: 0,
        wiki_path: wikiPath
      };
    });
  });
  return out;
}

function applyInitialChatDefaults(config) {
  if (!config || state.chatInitialized) return;
  const defaultModel = String(config?.upstream?.model || '').trim() || 'local-mvp-model';
  state.model = defaultModel;
  state.agenticModel = defaultModel;
  state.ragEnabled = config?.rag?.enabledDefault ?? true;
  state.agenticEnabled = false;
  state.docTopK = Number(config?.rag?.docTopKDefault || 20);
  state.stream = true;
  state.chatInitialized = true;
}

function activeJobCount() {
  return state.jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))).length;
}

function wikiImportJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_import');
}

function wikiKbImportJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_kb_import');
}

function vectorRebuildJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_vector_rebuild');
}

function vectorDrainJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_vector_drain');
}

function vectorJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : [])
    .filter((job) => new Set(['wiki_vector_drain', 'wiki_vector_rebuild']).has(String(job.kind || '')));
}

function latestVectorRebuildJob() {
  return vectorRebuildJobs()[0] || null;
}

function latestVectorDrainJob() {
  return vectorDrainJobs()[0] || null;
}

function activeVectorRebuildJob() {
  const rows = vectorRebuildJobs();
  const preferredId = String(state.wikiVectorRebuildJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function activeVectorDrainJob() {
  const rows = vectorDrainJobs();
  const preferredId = String(state.wikiVectorDrainJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function currentVectorJob() {
  const active = activeVectorDrainJob() || activeVectorRebuildJob();
  if (active) return active;
  return vectorJobs()[0] || latestVectorDrainJob() || latestVectorRebuildJob();
}

function latestWikiImportJob() {
  return wikiImportJobs()[0] || null;
}

function activeWikiImportJob() {
  const rows = wikiImportJobs();
  const preferredId = String(state.wikiImportJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function latestCompletedWikiImportJob() {
  return wikiImportJobs().find((job) => String(job.status || '') === 'completed') || null;
}

function currentWikiImportPanelJob() {
  return activeWikiImportJob() || latestWikiImportJob();
}

function latestWikiKbImportJob() {
  return wikiKbImportJobs()[0] || null;
}

function activeWikiKbImportJob() {
  const rows = wikiKbImportJobs();
  const preferredId = String(state.wikiKbImportJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function latestCompletedWikiKbImportJob() {
  return wikiKbImportJobs().find((job) => String(job.status || '') === 'completed') || null;
}

function currentWikiKbImportPanelJob() {
  return activeWikiKbImportJob() || latestWikiKbImportJob();
}

function formatJobProgress(progress) {
  if (!progress || typeof progress !== 'object') return '';
  const current = Number(progress.current || 0);
  const total = Number(progress.total || 0);
  const unit = String(progress.unit || 'items').trim() || 'items';
  if (total > 0) {
    const percent = Math.min(100, Math.max(0, Math.round((current / total) * 100)));
    return `${formatNumber(current)} / ${formatNumber(total)} ${unit} · ${percent}%`;
  }
  if (current > 0) {
    return `${formatNumber(current)} ${unit}`;
  }
  return '';
}

function formatCompactJobDuration(value) {
  const milliseconds = Number(value);
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return '';
  const totalSeconds = Math.max(0, Math.ceil(milliseconds / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (totalMinutes < 60) return `${totalMinutes}m${seconds ? ` ${seconds}s` : ''}`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h${minutes ? ` ${minutes}m` : ''}`;
}

function vectorJobMetric(sources, key) {
  for (const source of sources) {
    if (!source || typeof source !== 'object' || !Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = Number(source[key]);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

function formatVectorJobThroughput(job) {
  const progress = job?.progress && typeof job.progress === 'object' ? job.progress : null;
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const resultProgress = result?.progress && typeof result.progress === 'object' ? result.progress : null;
  const sources = [progress, resultProgress, result];
  const elapsedMs = vectorJobMetric(sources, 'elapsedMs');
  const processed = Number(progress?.processed ?? resultProgress?.processed ?? result?.processed ?? job?.stats?.processed ?? 0);
  const remaining = Number(progress?.remaining ?? resultProgress?.remaining ?? result?.remaining ?? job?.stats?.remaining ?? 0);
  const reportedRate = vectorJobMetric(sources, 'docsPerSecond');
  const docsPerSecond = reportedRate && reportedRate > 0
    ? reportedRate
    : elapsedMs && elapsedMs > 0 && processed > 0
      ? (processed * 1000) / elapsedMs
      : 0;
  const reportedEtaMs = vectorJobMetric(sources, 'etaMs');
  const etaMs = reportedEtaMs && reportedEtaMs > 0
    ? reportedEtaMs
    : docsPerSecond > 0 && remaining > 0
      ? (remaining / docsPerSecond) * 1000
      : 0;
  const writeBatches = vectorJobMetric(sources, 'writeBatches');
  return [
    docsPerSecond > 0 ? `${formatNumber(Math.round(docsPerSecond * 100) / 100)} docs/s` : '',
    elapsedMs != null ? `elapsed=${formatCompactJobDuration(elapsedMs)}` : '',
    etaMs > 0 ? `ETA=${formatCompactJobDuration(etaMs)}` : '',
    writeBatches != null ? `write batches=${formatNumber(Math.floor(writeBatches))}` : ''
  ].filter(Boolean).join(' · ');
}

function parseWikiImportError(value) {
  let message = String(value?.message || value || '').trim();
  const explicitCode = String(value?.code || '').trim();
  if (!message) return { code: '', detail: '' };
  message = message.replace(/^Error:\s*/i, '');
  for (const prefix of ['wiki_import_worker_failed:', 'wiki_import_worker_error:']) {
    if (message.startsWith(prefix)) {
      message = message.slice(prefix.length);
    }
  }
  const codes = [
    'markdown_import_folder_required',
    'markdown_import_invalid_folder_path',
    'markdown_import_folder_not_found',
    'markdown_import_not_directory',
    'markdown_import_folder_unreadable',
    'markdown_import_folder_stat_failed',
    'markdown_import_no_markdown_files',
    'target_path_required',
    'invalid_wiki_folder_path',
    'invalid_wiki_path',
    'invalid_markdown_import_target_mode',
    'invalid_markdown_import_conflict_policy',
    'job_canceled'
  ];
  if (codes.includes(explicitCode)) {
    return { code: explicitCode, detail: message === explicitCode ? '' : message };
  }
  for (const code of codes) {
    if (message === code) return { code, detail: '' };
    if (message.startsWith(`${code}:`)) {
      let detail = message.slice(code.length + 1);
      while (detail.startsWith(`${code}:`)) {
        detail = detail.slice(code.length + 1);
      }
      return { code, detail };
    }
  }
  return { code: '', detail: message };
}

function wikiImportErrorMessage(value) {
  const parsed = parseWikiImportError(value);
  const detail = String(parsed.detail || '').trim();
  if (parsed.code === 'markdown_import_folder_required') return 'Markdown 폴더를 입력하거나 선택하세요.';
  if (parsed.code === 'markdown_import_invalid_folder_path') return `Markdown 폴더 경로가 올바르지 않습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'markdown_import_folder_not_found') return `Markdown 폴더를 찾을 수 없습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'markdown_import_not_directory') return `Markdown 폴더가 아닙니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'markdown_import_folder_unreadable') return `Markdown 폴더를 읽을 수 없습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'markdown_import_folder_stat_failed') return `Markdown 폴더 정보를 확인하지 못했습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'markdown_import_no_markdown_files') return `Markdown 파일(.md)이 없습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'target_path_required') return '대상 Wiki path를 입력하세요.';
  if (parsed.code === 'invalid_wiki_folder_path' || parsed.code === 'invalid_wiki_path') {
    return `대상 Wiki path가 올바르지 않습니다. wiki/... 형식의 폴더 경로를 입력하세요${detail ? `: ${detail}` : ''}`;
  }
  if (parsed.code === 'invalid_markdown_import_target_mode') return 'Markdown 가져오기 대상 설정이 올바르지 않습니다.';
  if (parsed.code === 'invalid_markdown_import_conflict_policy') return 'Markdown 가져오기 충돌 처리 설정이 올바르지 않습니다.';
  if (parsed.code === 'job_canceled') return 'Markdown 가져오기를 취소했습니다.';
  return detail || parsed.code || '알 수 없는 오류가 발생했습니다.';
}

function wikiImportStatusLabel(job) {
  const status = String(job?.status || '').trim();
  const phase = String(job?.phase || '').trim();
  const labels = {
    queued: '대기 중',
    scanning: 'Markdown 파일 확인 중',
    importing: '가져오는 중',
    completed: '완료',
    failed: '실패',
    canceled: '취소됨'
  };
  return labels[phase] || labels[status] || phase || status || '대기 중';
}

function formatWikiImportProgress(job) {
  if (!job) return '';
  const status = String(job.status || '').trim();
  const phase = String(job.phase || '').trim();
  const progress = job.progress && typeof job.progress === 'object' ? job.progress : {};
  const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
  const current = Number(progress.current || 0);
  const total = Number(progress.total || stats.scanned || 0);
  if (total > 0) {
    const safeCurrent = Math.min(Math.max(0, current), total);
    const percent = Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)));
    return `진행 ${formatNumber(safeCurrent)} / ${formatNumber(total)}개 파일 · ${percent}%`;
  }
  if (current > 0) return `진행 ${formatNumber(current)}개 파일`;
  if (phase === 'scanning') return 'Markdown 파일을 찾는 중입니다.';
  if (status === 'completed') return '완료';
  if (status === 'failed') return '오류로 중단되었습니다.';
  if (status === 'canceled') return '취소되었습니다.';
  return '';
}

function summarizeWikiImportStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const order = [
    ['scanned', '스캔'],
    ['imported', '가져옴'],
    ['created', '생성'],
    ['updated', '갱신'],
    ['skipped', '건너뜀'],
    ['renamed', '이름변경']
  ];
  return order
    .filter(([key]) => Number.isFinite(Number(stats[key])))
    .map(([key, label]) => `${label} ${formatNumber(stats[key])}`)
    .join(' · ');
}

function wikiImportCompletionMessage(job) {
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const stats = result?.stats || job?.stats || null;
  const statsText = summarizeWikiImportStats(stats);
  return `Markdown 가져오기를 완료했습니다.${statsText ? ` ${statsText}` : ' 정상 종료되었습니다.'}`;
}

function wikiKbImportErrorMessage(value) {
  const parsed = parseWikiImportError(value);
  const detail = String(parsed.detail || '').trim();
  if (parsed.code === 'zip_path_required') return 'KB ZIP 파일을 선택하세요.';
  if (parsed.code === 'kb_zip_manifest_missing') return 'KB ZIP manifest(kb-export.json)가 없습니다.';
  if (parsed.code === 'kb_zip_manifest_invalid') return `KB ZIP manifest가 올바르지 않습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'kb_zip_schema_unsupported') return `지원하지 않는 KB ZIP schema입니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'kb_zip_entry_unsafe') return `KB ZIP에 안전하지 않은 경로가 있습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'kb_zip_doc_body_missing') return `KB ZIP 문서 본문이 누락되었습니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'kb_zip_layer_conflict') return `기존 KB 문서 layer와 ZIP layer가 충돌합니다${detail ? `: ${detail}` : ''}`;
  if (parsed.code === 'job_canceled') return 'KB ZIP 가져오기를 취소했습니다.';
  return detail || parsed.code || 'KB ZIP 처리 중 알 수 없는 오류가 발생했습니다.';
}

function wikiKbImportStatusLabel(job) {
  const status = String(job?.status || '').trim();
  const phase = String(job?.phase || '').trim();
  const labels = {
    queued: '대기 중',
    importing: 'KB 복원 중',
    completed: '완료',
    failed: '실패',
    canceled: '취소됨'
  };
  return labels[phase] || labels[status] || phase || status || '대기 중';
}

function formatWikiKbImportProgress(job) {
  if (!job) return '';
  const status = String(job.status || '').trim();
  const phase = String(job.phase || '').trim();
  const progress = job.progress && typeof job.progress === 'object' ? job.progress : {};
  const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
  const current = Number(progress.current || 0);
  const total = Number(progress.total || stats.scanned || 0);
  if (total > 0) {
    const safeCurrent = Math.min(Math.max(0, current), total);
    const percent = Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)));
    return `진행 ${formatNumber(safeCurrent)} / ${formatNumber(total)}개 문서 · ${percent}%`;
  }
  if (current > 0) return `진행 ${formatNumber(current)}개 문서`;
  if (phase === 'importing') return 'KB ZIP 문서를 복원하는 중입니다.';
  if (status === 'completed') return '완료';
  if (status === 'failed') return '오류로 중단되었습니다.';
  if (status === 'canceled') return '취소되었습니다.';
  return '';
}

function summarizeWikiKbImportStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const order = [
    ['scanned', '스캔'],
    ['rawImported', 'raw 생성'],
    ['rawUpdated', 'raw 갱신'],
    ['wikiImported', 'wiki 생성'],
    ['wikiUpdated', 'wiki 갱신'],
    ['skipped', '건너뜀'],
    ['errors', '오류']
  ];
  return order
    .filter(([key]) => Number.isFinite(Number(stats[key])))
    .map(([key, label]) => `${label} ${formatNumber(stats[key])}`)
    .join(' · ');
}

function wikiKbImportCompletionMessage(job) {
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const stats = result?.stats || job?.stats || null;
  const statsText = summarizeWikiKbImportStats(stats);
  return `KB ZIP 가져오기를 완료했습니다.${statsText ? ` ${statsText}` : ''}`;
}

function summarizeJobStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const order = [
    ['source_count', 'sources'],
    ['unit_count', 'units'],
    ['read_units', 'read'],
    ['accepted_units', 'accepted'],
    ['evidence_count', 'evidence'],
    ['read_groups', 'groups'],
    ['retrieved_groups', 'retrieved'],
    ['followups', 'followups'],
    ['failed_sources', 'failed'],
    ['subqueries', 'queries'],
    ['scanned', 'scanned'],
    ['imported', 'imported'],
    ['created', 'created'],
    ['updated', 'updated'],
    ['skipped', 'skipped'],
    ['renamed', 'renamed']
  ];
  return order
    .filter(([key]) => Number.isFinite(Number(stats[key])))
    .map(([key, label]) => `${label}=${formatNumber(stats[key])}`)
    .join(' · ');
}

function currentSessionPresetKey() {
  return Object.entries(SESSION_PRESETS).find(([, preset]) => {
    return Number(preset.docTopK) === Number(state.docTopK);
  })?.[0] || '';
}

function fallbackModelId() {
  return String(state.model || state.configSnapshot?.saved?.upstream?.model || 'local-mvp-model').trim() || 'local-mvp-model';
}

function fallbackModelRecord() {
  const cfg = currentConfig();
  const modelMeta = cfg.upstream?.modelMeta && typeof cfg.upstream.modelMeta === 'object' ? cfg.upstream.modelMeta : {};
  const id = String(cfg.upstream?.model || state.model || 'local-mvp-model').trim() || 'local-mvp-model';
  return {
    id,
    label: String(modelMeta.label || id).trim() || id,
    description: String(modelMeta.description || '').trim(),
    ownedBy: String(modelMeta.ownedBy || '').trim(),
    parameterSize: String(modelMeta.parameterSize || '').trim(),
    quantization: String(modelMeta.quantization || '').trim(),
    family: String(modelMeta.family || '').trim(),
    families: Array.isArray(modelMeta.families) ? modelMeta.families : [],
    format: String(modelMeta.format || '').trim(),
    tokenizer: String(modelMeta.tokenizer || '').trim(),
    contextWindow: Number.isFinite(Number(modelMeta.contextWindow)) && Number(modelMeta.contextWindow) > 0
      ? Number(modelMeta.contextWindow)
      : null,
    contextWindowSource: String(modelMeta.contextWindowSource || '').trim() || 'unknown',
    maxOutputTokens: Number.isFinite(Number(modelMeta.maxOutputTokens)) ? Number(modelMeta.maxOutputTokens) : null,
    supportedParameters: Array.isArray(modelMeta.supportedParameters) ? modelMeta.supportedParameters : [],
    inputModalities: Array.isArray(modelMeta.inputModalities) ? modelMeta.inputModalities : [],
    outputModalities: Array.isArray(modelMeta.outputModalities) ? modelMeta.outputModalities : [],
    toolCallStrategy: String(modelMeta.toolCallStrategy || '').trim(),
    supportsNativeToolCalls: Boolean(modelMeta.supportsNativeToolCalls),
    supportsJsonMode: Boolean(modelMeta.supportsJsonMode),
    supportsTemperature: Boolean(modelMeta.supportsTemperature),
    reasoningMode: String(modelMeta.reasoningMode || '').trim(),
    recommendedForAgentic: modelMeta.recommendedForAgentic !== false,
    profileWarnings: Array.isArray(modelMeta.profileWarnings) ? modelMeta.profileWarnings : []
  };
}

function availableModelRecords() {
  return state.modelOptions.length ? state.modelOptions : [fallbackModelRecord()];
}

function availableAdminModelRecords() {
  return state.adminModelOptions.length ? state.adminModelOptions : [fallbackModelRecord()];
}

function normalizeStoredModelMeta(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: String(row.id || '').trim(),
    label: String(row.label || row.id || '').trim(),
    description: String(row.description || '').trim(),
    ownedBy: String(row.ownedBy || '').trim(),
    parameterSize: String(row.parameterSize || '').trim(),
    quantization: String(row.quantization || '').trim(),
    family: String(row.family || '').trim(),
    families: Array.isArray(row.families) ? row.families.map((item) => String(item || '').trim()).filter(Boolean) : [],
    format: String(row.format || '').trim(),
    tokenizer: String(row.tokenizer || '').trim(),
    contextWindow: Number.isFinite(Number(row.contextWindow)) && Number(row.contextWindow) > 0
      ? Number(row.contextWindow)
      : null,
    contextWindowSource: String(row.contextWindowSource || '').trim() || 'unknown',
    maxOutputTokens: Number.isFinite(Number(row.maxOutputTokens)) ? Number(row.maxOutputTokens) : null,
    supportedParameters: Array.isArray(row.supportedParameters) ? row.supportedParameters.map((item) => String(item || '').trim()).filter(Boolean) : [],
    inputModalities: Array.isArray(row.inputModalities) ? row.inputModalities.map((item) => String(item || '').trim()).filter(Boolean) : [],
    outputModalities: Array.isArray(row.outputModalities) ? row.outputModalities.map((item) => String(item || '').trim()).filter(Boolean) : [],
    toolCallStrategy: String(row.toolCallStrategy || row.profile?.toolCallStrategy || '').trim(),
    supportsNativeToolCalls: Boolean(row.supportsNativeToolCalls ?? row.profile?.supportsNativeToolCalls),
    supportsJsonMode: Boolean(row.supportsJsonMode ?? row.profile?.supportsJsonMode),
    supportsTemperature: Boolean(row.supportsTemperature ?? row.profile?.supportsTemperature),
    reasoningMode: String(row.reasoningMode || row.profile?.reasoningMode || '').trim(),
    recommendedForAgentic: row.recommendedForAgentic !== false && row.profile?.recommendedForAgentic !== false,
    profileWarnings: Array.isArray(row.profileWarnings)
      ? row.profileWarnings.map((item) => String(item || '').trim()).filter(Boolean)
      : Array.isArray(row.profile?.warnings)
        ? row.profile.warnings.map((item) => String(item || '').trim()).filter(Boolean)
        : []
  };
}

function findModelRecord(modelId) {
  const wanted = String(modelId || '').trim();
  if (!wanted) return normalizeStoredModelMeta(fallbackModelRecord());
  const matched = availableModelRecords().find((row) => row.id === wanted);
  if (matched) return normalizeStoredModelMeta(matched);
  const fallback = fallbackModelRecord();
  return normalizeStoredModelMeta(wanted === fallback.id ? fallback : { ...fallback, id: wanted, label: wanted });
}

function agenticCapableModelRecords() {
  return availableModelRecords()
    .map(normalizeStoredModelMeta)
    .filter((row) => row && row.id && row.recommendedForAgentic !== false);
}

function defaultAgenticModelId() {
  const capable = agenticCapableModelRecords();
  const configured = String(
    state.configSnapshot?.saved?.upstream?.model ||
    state.configSnapshot?.applied?.upstream?.model ||
    currentConfig()?.upstream?.model ||
    ''
  ).trim();
  return capable.find((row) => row.id === configured)?.id ||
    capable[0]?.id ||
    '';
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

function findAdminModelRecord(modelId) {
  const wanted = String(modelId || '').trim();
  if (!wanted) return normalizeStoredModelMeta(fallbackModelRecord());
  const matched = availableAdminModelRecords().find((row) => row.id === wanted);
  if (matched) return normalizeStoredModelMeta(matched);
  const fallback = fallbackModelRecord();
  return normalizeStoredModelMeta(wanted === fallback.id ? fallback : { ...fallback, id: wanted, label: wanted });
}

function formatModelMetaValue(value, suffix = '') {
  if (value == null || value === '') return '-';
  if (typeof value === 'number') {
    return `${formatNumber(value)}${suffix}`;
  }
  if (Array.isArray(value)) {
    const joined = value.filter(Boolean).join(', ');
    return joined || '-';
  }
  return `${String(value)}${suffix}`;
}

function filteredThreads() {
  const rows = [...state.threads];
  if (!rows.some((row) => row.threadId === state.threadId)) {
    rows.unshift({ threadId: state.threadId, messages: state.messages || [], updatedAt: Date.now() });
  }

  const query = state.threadQuery.trim().toLowerCase();
  if (!query) return rows;
  return rows.filter((row) => {
    return threadSearchText(row).includes(query);
  });
}

function filteredJobs() {
  if (state.jobFilter === 'active') {
    return state.jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || '')));
  }
  if (state.jobFilter === 'failed') {
    return state.jobs.filter((job) => String(job.status || '') === 'failed');
  }
  if (state.jobFilter === 'completed') {
    return state.jobs.filter((job) => String(job.status || '') === 'completed');
  }
  return [...state.jobs];
}

function setPrimaryNavigationOpen(open) {
  const expanded = Boolean(open);
  document.body.classList.toggle('nav-open', expanded);
  document.getElementById('openNavBtn')?.setAttribute('aria-expanded', String(expanded));
}

function setView(view) {
  const nextView = view === 'operations' ? 'admin' : view;
  if (state.view === 'knowledge' && nextView !== 'knowledge' && !confirmWikiSourceNavigation('', { force: true })) {
    return;
  }
  state.view = Object.prototype.hasOwnProperty.call(VIEW_META, nextView) ? nextView : 'workspace';
  setPrimaryNavigationOpen(false);
  updateView();
}

function applySessionPreset(presetKey) {
  const preset = SESSION_PRESETS[presetKey];
  if (!preset) return;
  state.agenticEnabled = false;
  state.docTopK = preset.docTopK;
  syncChatControls();
}

function syncAdminRangePair(numberId, rangeId, options = {}) {
  const numberEl = document.getElementById(numberId);
  const rangeEl = document.getElementById(rangeId);
  if (!numberEl || !rangeEl) return null;

  const min = Number.isFinite(Number(options.min)) ? Number(options.min) : Number(rangeEl.min || 1) || 1;
  const max = Number.isFinite(Number(options.max)) ? Number(options.max) : Number(rangeEl.max || min) || min;
  const fallback = Number.isFinite(Number(options.fallback)) ? Number(options.fallback) : min;
  const stepped = Number(options.step || rangeEl.step || 1) || 1;
  const rawValue = Number(numberEl.value || rangeEl.value || fallback);
  const finiteValue = Number.isFinite(rawValue) ? rawValue : fallback;
  const clamped = Math.max(min, Math.min(max, Math.round(finiteValue / stepped) * stepped));

  numberEl.value = String(clamped);
  rangeEl.value = String(clamped);
  return clamped;
}

function renderAdminUi() {
  state.adminSection = normalizeAdminSection(state.adminSection);
  document.querySelectorAll('[data-admin-section]').forEach((button) => {
    const active = button.dataset.adminSection === state.adminSection;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('[data-admin-section-panel]').forEach((panel) => {
    const active = panel.dataset.adminSectionPanel === state.adminSection;
    panel.hidden = !active;
    panel.classList.toggle('hidden', !active);
  });

  const advancedZone = document.getElementById('adminAdvancedSections');
  if (advancedZone) {
    advancedZone.classList.remove('hidden');
  }

  const tokenInput = document.getElementById('upstreamToken');
  if (tokenInput) {
    tokenInput.type = state.adminTokenVisible ? 'text' : 'password';
  }

  const tokenToggle = document.getElementById('toggleUpstreamTokenVisibility');
  if (tokenToggle) {
    tokenToggle.textContent = state.adminTokenVisible ? '숨기기' : '보기';
    tokenToggle.setAttribute('aria-pressed', String(state.adminTokenVisible));
  }

  const docTopK = syncAdminRangePair('adminDocTopKDefault', 'adminDocTopKDefaultRange', { min: 1, max: 50, fallback: 20 });
  const totalChars = syncAdminRangePair('adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange', {
    min: 4000,
    max: MAX_CONTEXT_BUDGET_CHARS,
    step: 1000,
    fallback: 64000
  });
  let docChars = syncAdminRangePair('adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange', {
    min: 2000,
    max: MAX_CONTEXT_BUDGET_CHARS,
    step: 1000,
    fallback: 52000
  });
  if (Number.isFinite(totalChars) && Number.isFinite(docChars) && docChars > totalChars) {
    docChars = totalChars;
    setValue('adminContextDocsMaxChars', docChars);
    setValue('adminContextDocsMaxCharsRange', docChars);
  }
  const upstreamMaxBytes = syncAdminRangePair('adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange', {
    min: MIN_UPSTREAM_MAX_BYTES,
    max: MAX_UPSTREAM_MAX_BYTES,
    step: 1000,
    fallback: DEFAULT_UPSTREAM_MAX_BYTES
  });

  setInfo('adminDocTopKDefaultHint', `통합 근거 ${formatNumber(docTopK || 0)}개`);
  setInfo('adminContextMaxCharsTotalHint', `총 ${formatCharsCompact(totalChars)}`);
  setInfo('adminContextDocsMaxCharsHint', `근거 ${formatCharsCompact(docChars)}`);
  setInfo('adminUpstreamMaxBytesHint', `${formatBytesCompact(upstreamMaxBytes)} upstream JSON budget`);

  const logRotateBytesField = document.getElementById('adminLogRotateMaxBytes');
  const logRotateBytes = previewMegabytesToBytes(logRotateBytesField?.value, 20 * BYTES_PER_MB);
  setInfo('adminLogRotateMaxBytesHint', `현재 ${formatBytesCompact(logRotateBytes)} · 도달하면 app.log를 회전합니다.`);
  renderAdminVectorStatus();
  renderAdminSkills();
}

function embeddingProviderLabel(value) {
  const provider = String(value || 'local_transformers').trim();
  if (provider === 'local_transformers') return 'Local Transformers';
  if (provider === 'openai_compatible') return 'OpenAI-compatible';
  return 'Disabled';
}

function vectorReasonLabel(reason) {
  const key = String(reason || '').trim();
  const labels = {
    pending_write: '문서 변경 후 drain 대기',
    delete_cleanup: '삭제 문서 벡터 정리 대기',
    retry_after_failure: 'sync 실패 후 재시도 대기',
    doc_missing_cleanup: '사라진 문서 큐 정리 대기',
    non_wiki_cleanup: '비활성/비-Wiki 큐 정리 대기',
    support_unavailable: 'Embedding 또는 LanceDB 사용 불가',
    queue_pending: '벡터 큐가 남아 있음',
    failed_rows: '실패 상태 문서가 있음',
    config_changed_or_unknown: '현재 설정에 맞는 synced 벡터가 없음',
    vector_hash_mismatch: '현재 설정/문서 hash와 기존 벡터가 다름',
    vector_table_missing_for_synced_docs: '모델/차원 변경으로 전체 rebuild 필요'
  };
  return labels[key] || key || '알 수 없음';
}

function vectorReasonRowsHtml(id, title, rows) {
  const items = Array.isArray(rows) ? rows : [];
  const body = items.length
    ? items.map((row) => {
        const reason = typeof row === 'string' ? row : row.reason;
        const count = typeof row === 'string' ? 0 : Number(row.count || 0);
        return `<span class="admin-meta-chip">${esc(vectorReasonLabel(reason))}${count ? ` ${formatNumber(count)}` : ''}</span>`;
      }).join('')
    : '<span class="admin-meta-chip">없음</span>';
  return `
    <section class="admin-mini-stat two-col" id="${escAttr(id)}">
      <span class="admin-mini-stat-label">${esc(title)}</span>
      <div class="admin-meta-chip-row">${body}</div>
    </section>
  `;
}

function renderAdminVectorStatus() {
  const grid = document.getElementById('adminVectorStatusGrid');
  const notice = document.getElementById('adminVectorNotice');
  if (!grid || !notice) return;
  const cfg = currentConfig();
  const wiki = cfg.wiki || {};
  const support = state.status?.wikiVectorSupport || state.wikiStats?.vectorSupport || {};
  const stats = state.wikiStats || {};
  const enabledField = document.getElementById('adminWikiSemanticSearchEnabled');
  const cutoffField = document.getElementById('adminWikiSemanticScoreThreshold');
  const semanticEnabled = enabledField ? Boolean(enabledField.checked) : wiki.semanticSearchEnabled !== false;
  const provider = String(support.embeddingProvider || wiki.embeddingProvider || 'local_transformers');
  const model = String(support.embeddingModel || wiki.embeddingModel || 'intfloat/multilingual-e5-small');
  const dimensions = Number(support.embeddingDimensions || wiki.embeddingDimensions || 384);
  const device = String(support.embeddingDevice || wiki.embeddingDevice || 'auto');
  const dtype = String(support.embeddingDtype || wiki.embeddingDtype || 'q8');
  const scoreCutoff = previewUnitNumber(cutoffField?.value, Number(wiki.semanticScoreThreshold ?? 0.7));
  const lanceOk = Boolean(support.lanceOk ?? state.status?.lanceEnabled);
  const supportEnabled = Boolean(support.ok ?? (support.embeddingEnabled && lanceOk));
  const reason = String(support.reason || (semanticEnabled && provider !== 'disabled' ? 'pending_status' : 'embedding_disabled'));
  const vectorQueue = stats.vectorQueue && typeof stats.vectorQueue === 'object' ? stats.vectorQueue : {};
  const vectorReindex = stats.vectorReindex && typeof stats.vectorReindex === 'object' ? stats.vectorReindex : {};
  const activeDrain = activeVectorDrainJob();
  const activeDrainStats = activeDrain?.stats && typeof activeDrain.stats === 'object' ? activeDrain.stats : {};
  const activeDrainProgress = activeDrain?.progress && typeof activeDrain.progress === 'object' ? activeDrain.progress : {};
  const embeddingTelemetry = state.status?.embeddingHostTelemetry || stats.embeddingHostTelemetry || {};
  const lastEmbedding = embeddingTelemetry.last && typeof embeddingTelemetry.last === 'object'
    ? embeddingTelemetry.last
    : null;
  const lastEmbeddingThermalState = lastEmbedding
    && lastEmbedding.outcome === 'completed'
    && lastEmbedding.workerRuntimeMs != null
    && typeof lastEmbedding.coldStart === 'boolean'
    ? ` · ${lastEmbedding.coldStart ? 'cold' : 'warm'}`
    : '';
  const durablePending = Number(vectorQueue.total ?? stats.vectorPending ?? 0);
  const durableStaged = Math.max(0, Number(vectorQueue.staged || 0));
  const liveStaged = Number(activeDrainProgress.staged);
  const staged = activeDrain && Number.isFinite(liveStaged)
    ? Math.max(0, liveStaged)
    : durableStaged;
  const failed = Math.max(Number(stats.vectorFailed || 0), Number(activeDrainStats.failed || 0));
  const queueProgressValue = `${formatNumber(durablePending)} / ${formatNumber(staged)}`;
  const queueDetail = [
    'total / staged',
    `${formatNumber(failed)} failed`
  ].join(' · ');
  const tableName = String(support.tableName || '').trim();
  const statusValue = supportEnabled ? 'Enabled' : semanticEnabled && provider !== 'disabled' ? 'Check' : 'Disabled';
  const statusTone = supportEnabled ? 'good' : semanticEnabled && provider !== 'disabled' ? 'warning' : '';
  const issueText = (Array.isArray(support.errors) && support.errors.length)
    ? support.errors[0]
    : reason || 'ready';

  grid.innerHTML = `
    <section class="admin-meta-hero compact two-col">
      <div class="admin-meta-copy">
        <span class="admin-meta-label">Semantic vector</span>
        <strong class="admin-meta-title">${esc(statusValue)}</strong>
        <span class="admin-meta-note">${esc(issueText)}</span>
      </div>
      <div class="admin-meta-chip-row">
        <span class="admin-meta-chip">${esc(embeddingProviderLabel(provider))}</span>
        <span class="admin-meta-chip">${esc(model || 'model unset')}</span>
        <span class="admin-meta-chip">${esc(dimensions ? `${formatNumber(dimensions)} dims` : 'dims unset')}</span>
        <span class="admin-meta-chip">${esc(`${device}/${dtype}`)}</span>
        ${support.embeddingRuntimeDevice ? `<span class="admin-meta-chip">runtime ${esc(support.embeddingRuntimeDevice)}</span>` : ''}
      </div>
    </section>
    ${adminMiniStatHtml('LanceDB', lanceOk ? 'Ready' : 'Missing', support.loadedName || 'native module', lanceOk ? 'good' : 'warning')}
    ${adminMiniStatHtml('Vector', statusValue, supportEnabled ? 'search enabled' : reason || 'disabled', statusTone)}
    ${adminMiniStatHtml('Cutoff', scoreCutoff > 0 ? scoreCutoff.toFixed(2) : 'Off', 'semantic score', '')}
    ${adminMiniStatHtml('Queue', queueProgressValue, queueDetail, failed ? 'warning' : '')}
    ${adminMiniStatHtml('Table', tableName || '-', tableName ? 'active schema' : 'not created', '')}
    ${adminMiniStatHtml('Rows', formatNumber(support.rowCount || 0), support.vectorIndexReady ? 'vector_idx ready' : 'vector_idx pending', support.vectorIndexReady ? 'good' : '')}
    ${adminMiniStatHtml('Doc index', support.docIdIndexReady ? 'Ready' : 'Pending', 'doc_id_idx', support.docIdIndexReady ? 'good' : '')}
    ${lastEmbedding ? adminMiniStatHtml(
      'Embedding last',
      formatCompactJobDuration(Number(lastEmbedding.hostTotalMs || 0)),
      `${formatNumber(lastEmbedding.textCount || 0)} texts · queue ${formatCompactJobDuration(Number(lastEmbedding.queueWaitMs || 0))}${lastEmbeddingThermalState}`,
      lastEmbedding.outcome === 'completed' ? 'good' : 'warning'
    ) : ''}
    ${support.embeddingDeviceFallbackReason ? adminMiniStatHtml('Fallback', 'CPU', support.embeddingDeviceFallbackReason, 'warning') : ''}
    ${vectorReasonRowsHtml('adminVectorQueueReasons', 'Queue reasons', vectorQueue.reasons || [])}
    ${vectorReasonRowsHtml('adminVectorReindexReasons', vectorReindex.needed ? 'Reindex/drain needed' : 'Reindex/drain', vectorReindex.reasons || [])}
  `;
  setNotice(
    'adminVectorNotice',
    supportEnabled
      ? 'Embedding vector 검색을 사용할 수 있습니다.'
      : semanticEnabled && provider !== 'disabled'
        ? `Embedding 설정을 확인하세요: ${issueText}`
        : 'Semantic vector 검색은 비활성화되어 있습니다.',
    supportEnabled ? 'good' : semanticEnabled && provider !== 'disabled' ? 'warning' : 'neutral'
  );
  renderAdminVectorProgress();
}

function renderAdminVectorProgress() {
  const mount = document.getElementById('adminVectorProgress');
  const rebuildButton = document.getElementById('adminRebuildVectorIndexBtn');
  const fullRebuildButton = document.getElementById('adminFullRebuildVectorIndexBtn');
  const drainButton = document.getElementById('adminDrainVectorSyncBtn');
  const prewarmButton = document.getElementById('adminPrewarmEmbeddingBtn');
  const job = currentVectorJob();
  const active = Boolean(job && !TERMINAL_JOB_STATUSES.has(String(job.status || '')));
  if (rebuildButton) rebuildButton.disabled = active;
  if (fullRebuildButton) fullRebuildButton.disabled = active;
  if (drainButton) drainButton.disabled = active;
  if (prewarmButton) prewarmButton.disabled = active;
  if (!mount) return;
  if (!job) {
    mount.hidden = true;
    mount.innerHTML = '';
    return;
  }
  const status = String(job.status || 'queued');
  const phase = String(job.phase || '').trim();
  const progressText = formatJobProgress(job.progress);
  const throughputText = formatVectorJobThroughput(job);
  const stats = job.stats && typeof job.stats === 'object' ? job.stats : {};
  const failed = Number(stats.failed || job.result?.failed || 0);
  const remaining = Number(stats.remaining || job.result?.remaining || 0);
  const processed = Number(stats.processed || job.result?.processed || 0);
  const kind = String(job.kind || '') === 'wiki_vector_drain' ? 'Vector drain' : 'Vector 재색인';
  const details = [
    progressText,
    throughputText,
    processed ? `processed=${formatNumber(processed)}` : '',
    remaining ? `remaining=${formatNumber(remaining)}` : '',
    failed ? `failed=${formatNumber(failed)}` : ''
  ].filter(Boolean).join(' · ');
  mount.hidden = false;
  mount.className = `job-progress-status ${escAttr(jobTone(status))}`;
  mount.innerHTML = `
    <div class="job-progress-status-head">
      <span class="pill ${escAttr(jobTone(status))}">${esc(status)}</span>
      <span>${esc(kind)}</span>
      ${phase ? `<span>${esc(phase)}</span>` : ''}
    </div>
    ${details ? `<div class="job-meta">${esc(details)}</div>` : ''}
    ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
  `;
}

function renderSessionPresetButtons() {
  const activePreset = currentSessionPresetKey();
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.classList.toggle('active', button.dataset.sessionPreset === activePreset);
  });
}

function renderModelSelect() {
  const select = document.getElementById('workspaceModelSelect');
  const notice = document.getElementById('workspaceModelNotice');
  const refreshBtn = document.getElementById('refreshModelListBtn');
  if (!select || !notice) return;

  const options = availableModelRecords();
  const nextModel =
    options.find((row) => row.id === state.model)?.id ||
    options.find((row) => row.id === state.configSnapshot?.saved?.upstream?.model)?.id ||
    options[0]?.id ||
    fallbackModelId();

  state.model = nextModel;
  select.innerHTML = options
    .map((row) => `<option value="${esc(row.id)}">${esc(row.label)}</option>`)
    .join('');
  select.value = nextModel;
  select.disabled = state.modelOptionsLoading;
  if (refreshBtn) refreshBtn.disabled = state.modelOptionsLoading;

  if (state.modelOptionsLoading) {
    setNotice('workspaceModelNotice', '모델 목록을 불러오는 중입니다.', 'neutral');
  } else if (state.modelOptionsError) {
    setNotice('workspaceModelNotice', `모델 목록 조회 실패: ${state.modelOptionsError}`, 'warning');
  } else if (state.modelOptionsSourceUrl) {
    setNotice('workspaceModelNotice', `${options.length}개 모델 연결됨 · ${state.modelOptionsSourceUrl}`, 'good');
  } else {
    setNotice('workspaceModelNotice', `${options.length}개 모델을 사용할 수 있습니다.`, 'neutral');
  }
}

function renderAdminModelCatalog() {
  const select = document.getElementById('adminModelSelect');
  const notice = document.getElementById('adminModelCatalogNotice');
  const metaGrid = document.getElementById('adminModelMetaGrid');
  const refreshBtn = document.getElementById('refreshAdminModelCatalogBtn');
  if (!select || !notice || !metaGrid) return;

  const options = availableAdminModelRecords();
  const savedModel = String(state.configSnapshot?.saved?.upstream?.model || state.configSnapshot?.applied?.upstream?.model || '').trim();
  const savedModelMissing = Boolean(
    savedModel &&
    state.adminModelOptionsSourceUrl &&
    !state.adminModelOptionsLoading &&
    !options.some((row) => row.id === savedModel)
  );
  const selectOptions = savedModelMissing
    ? [
        {
          id: savedModel,
          label: `${savedModel} (저장됨, 현재 목록 없음)`,
          description: '저장된 기본 모델이지만 현재 upstream 모델 목록에는 없습니다.'
        },
        ...options
      ]
    : options;
  const currentValue =
    String(select.value || '').trim() ||
    savedModel ||
    options[0]?.id ||
    fallbackModelId();

  select.innerHTML = selectOptions
    .map((row) => `<option value="${esc(row.id)}">${esc(row.label || row.id)}</option>`)
    .join('');

  const nextValue =
    selectOptions.find((row) => row.id === currentValue)?.id ||
    selectOptions.find((row) => row.id === savedModel)?.id ||
    options[0]?.id ||
    fallbackModelId();
  select.value = nextValue;
  select.disabled = state.adminModelOptionsLoading;
  if (refreshBtn) refreshBtn.disabled = state.adminModelOptionsLoading;

  const selected = selectOptions.find((row) => row.id === nextValue) || findAdminModelRecord(nextValue);
  const family = selected?.family || formatModelMetaValue(selected?.families);
  const chips = [
    selected?.ownedBy ? `provider ${selected.ownedBy}` : '',
    selected?.parameterSize ? `size ${selected.parameterSize}` : '',
    selected?.quantization ? `quant ${selected.quantization}` : '',
    selected?.toolCallStrategy ? `agentic ${selected.toolCallStrategy}` : '',
    selected?.supportsNativeToolCalls ? 'native tools' : '',
    selected?.supportsJsonMode ? 'json mode' : ''
  ].filter(Boolean);
  metaGrid.innerHTML = `
    <section class="admin-meta-hero">
      <div class="admin-meta-copy">
        <span class="admin-meta-label">선택 모델</span>
        <strong class="admin-meta-title">${esc(selected?.label || selected?.id || '-')}</strong>
        <span class="admin-meta-note">${esc(selected?.id || '-')}</span>
      </div>
      <div class="admin-meta-chip-row">
        ${chips.length ? chips.map((chip) => `<span class="admin-meta-chip">${esc(chip)}</span>`).join('') : '<span class="admin-meta-chip">metadata unavailable</span>'}
      </div>
    </section>
    ${adminMiniStatHtml('ID', selected?.id || '-', 'model id', '')}
    ${adminMiniStatHtml('Context', formatModelMetaValue(selected?.contextWindow, ' tokens'), 'input', '')}
    ${adminMiniStatHtml('Output', formatModelMetaValue(selected?.maxOutputTokens, ' tokens'), 'output', '')}
    ${adminMiniStatHtml('Family', family || '-', selected?.format || '-', '')}
    ${adminMiniStatHtml('Agentic', selected?.recommendedForAgentic === false ? 'Limited' : (selected?.toolCallStrategy || '-'), selected?.reasoningMode || '-', selected?.profileWarnings?.length ? 'warning' : '')}
  `;

  if (state.adminModelOptionsLoading) {
    setNotice('adminModelCatalogNotice', '백엔드에서 모델 카탈로그를 불러오는 중입니다.', 'neutral');
  } else if (state.adminModelOptionsError) {
    setNotice('adminModelCatalogNotice', `모델 카탈로그 조회 실패: ${state.adminModelOptionsError}`, 'warning');
  } else if (savedModelMissing) {
    setNotice('adminModelCatalogNotice', `저장된 기본 모델 ${savedModel}이 현재 모델 목록에 없습니다. 실행 중인 모델을 선택한 뒤 설정 저장을 눌러야 LLM 정리에 반영됩니다.`, 'warning');
  } else if (state.adminModelOptionsSourceUrl) {
    setNotice('adminModelCatalogNotice', `${options.length}개 모델 동기화 완료 · ${state.adminModelOptionsSourceUrl}`, 'good');
  } else {
    setNotice('adminModelCatalogNotice', '저장된 기본 모델 정보만 사용 중입니다.', 'neutral');
  }
  renderAdminUi();
  renderAdminOverview();
}

function renderTokenMeta() {
  const grid = document.getElementById('tokenMetaGrid');
  const notice = document.getElementById('tokenStoredNotice');
  if (!grid || !notice) return;

  if (!state.tokenMeta) {
    setNotice('tokenStoredNotice', '토큰 저장 상태 확인 대기 중입니다.', 'neutral');
    grid.innerHTML = '';
    return;
  }

  const exists = Boolean(state.tokenMeta.exists);
  setNotice(
    'tokenStoredNotice',
    exists ? '현재 저장된 토큰이 있습니다.' : '현재 저장된 토큰이 없습니다.',
    exists ? 'good' : 'warning'
  );

  grid.innerHTML = `
    <section class="admin-meta-hero compact">
      <div class="admin-meta-copy">
        <span class="admin-meta-label">토큰 보관 상태</span>
        <strong class="admin-meta-title">${esc(exists ? 'Secret ready' : 'Secret missing')}</strong>
        <span class="admin-meta-note">${esc(exists ? 'stored' : 'not stored')}</span>
      </div>
      <div class="admin-meta-chip-row">
        <span class="admin-meta-chip">${esc(`profile ${state.tokenMeta.profileId || 'default'}`)}</span>
        <span class="admin-meta-chip">${esc(state.tokenMeta.sizeBytes ? formatBytesCompact(state.tokenMeta.sizeBytes) : 'size unknown')}</span>
      </div>
    </section>
    ${adminMiniStatHtml('상태', exists ? '저장됨' : '미저장', exists ? 'ready' : 'required', exists ? 'good' : 'warning')}
    ${adminMiniStatHtml('최근 저장', state.tokenMeta.modifiedAt ? formatTime(state.tokenMeta.modifiedAt) : '-', 'updated', '')}
    ${adminMiniStatHtml('보관 위치', '앱 내부 시크릿', 'local', '')}
  `;
  renderAdminUi();
  renderAdminOverview();
}

function renderSidebarSummary() {
  const el = document.getElementById('sidebarSummary');
  if (!el) return;

  const upstreamReady = Boolean(state.status?.upstream?.appliedBaseUrl);
  const tokenReady = Boolean(state.status?.upstream?.appliedTokenConfigured || state.status?.upstream?.storedTokenExists);
  const rawCount = wikiStatCount('byLayer', 'raw');
  const wikiCount = wikiStatCount('byLayer', 'wiki');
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

function adminCommandBarHtml() {
  return `
      <section class="panel admin-sticky-actions admin-command-bar" aria-labelledby="adminPageTitle">
        <h1 id="adminPageTitle" class="admin-command-title">Admin</h1>
        <span id="adminNotice" class="notice neutral" role="status" aria-live="polite">설정을 불러오는 중입니다.</span>
        <div class="toolbar wrap admin-command-actions" aria-label="설정 작업">
          <button type="button" id="loadConfigBtn" class="secondary">다시 읽기</button>
          <button type="button" id="resetConfigDraftBtn" class="secondary">폼 되돌리기</button>
          <button type="button" id="saveConfigBtn">설정 저장</button>
        </div>
      </section>
  `;
}

function adminConnectionSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-connection-card">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">UPSTREAM</p>
              <h2>연결</h2>
            </div>
            <button type="button" id="refreshAdminModelCatalogBtn" class="secondary">모델 동기화</button>
          </div>
          <div class="field-grid admin-connection-fields">
            <label class="field">
              <span>Base URL</span>
              <input id="adminBaseUrl" placeholder="http://192.168.50.23:8080" />
            </label>
            <label class="field">
              <span>기본 모델</span>
              <select id="adminModelSelect"></select>
            </label>
          </div>
          <span id="adminModelCatalogNotice" class="notice neutral">모델 카탈로그를 준비 중입니다.</span>
          <div id="adminModelMetaGrid" class="model-meta-grid"></div>
        </section>
  `;
}

function adminEndpointSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-endpoint-card">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">ENDPOINTS</p>
              <h2>API Paths</h2>
            </div>
          </div>
          <div class="field-grid admin-path-grid">
            <label class="field">
              <span>Local Provider models</span>
              <input id="adminProviderModelsPath" placeholder="/v1/models" />
            </label>
            <label class="field">
              <span>Local Provider chat</span>
              <input id="adminProviderChatCompletionsPath" placeholder="/v1/chat/completions" />
            </label>
            <label class="field">
              <span>Provider Wiki docs</span>
              <input id="adminProviderWikiDocsPath" placeholder="/v1/wiki/docs" />
            </label>
            <label class="field">
              <span>Provider Wiki query</span>
              <input id="adminProviderWikiQueryPath" placeholder="/v1/wiki/query" />
            </label>
            <label class="field">
              <span>Upstream models</span>
              <input id="adminUpstreamModelCatalogPath" placeholder="/v1/models" />
            </label>
            <label class="field">
              <span>Upstream chat</span>
              <input id="adminUpstreamChatCompletionsPath" placeholder="/v1/chat/completions" />
            </label>
          </div>
        </section>
  `;
}

function adminTokenSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-token-card">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">TOKEN</p>
              <h2>토큰</h2>
            </div>
            <div class="toolbar wrap">
              <button type="button" id="checkUpstreamToken" class="secondary">상태 확인</button>
              <button type="button" id="saveUpstreamToken">저장</button>
            </div>
          </div>
          <label class="field">
            <span>Secret</span>
            <div class="admin-secret-row">
              <input id="upstreamToken" type="password" autocomplete="off" placeholder="Bearer token 입력" />
              <button type="button" class="secondary slim-btn" id="toggleUpstreamTokenVisibility" aria-pressed="false">보기</button>
            </div>
          </label>
          <span id="tokenStoredNotice" class="notice neutral">토큰 저장 상태 확인 대기 중입니다.</span>
          <div id="tokenMetaGrid" class="token-meta-grid"></div>
        </section>
  `;
}

function adminSettingsFolderChevronHtml() {
  return `
    <svg class="admin-settings-folder-chevron" aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <path d="M7.5 4.75L12.5 10L7.5 15.25" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>
    </svg>
  `;
}

function adminRagSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-rag-card admin-retrieval-primary">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">RAG</p>
              <h2>RAG 기본값</h2>
            </div>
          </div>
          <p class="panel-copy admin-section-copy">대화에서 자주 조정하는 검색 개수와 문맥 범위를 한곳에서 관리합니다.</p>
          <div class="admin-settings-list admin-primary-settings-list">
            <label class="admin-setting-row admin-switch-setting-row">
              <span class="admin-setting-label">
                <strong>기본 RAG 활성화</strong>
                <small id="adminRagEnabledDefaultHint">새 대화에서 Wiki와 허용된 MCP 근거 검색을 기본으로 사용합니다.</small>
              </span>
              <span class="admin-setting-control admin-setting-switch-control">
                <input id="adminRagEnabledDefault" class="toggle-switch" type="checkbox" aria-describedby="adminRagEnabledDefaultHint" />
              </span>
            </label>
            <label class="admin-setting-row admin-switch-setting-row">
              <span class="admin-setting-label">
                <strong>MCP 데이터 근거 포함</strong>
                <small id="adminRagMcpSearchEnabledHint">읽기 전용으로 승인된 데이터 제공형 MCP 검색 결과를 Wiki와 함께 사용합니다.</small>
              </span>
              <span class="admin-setting-control admin-setting-switch-control">
                <input id="adminRagMcpSearchEnabled" class="toggle-switch" type="checkbox" aria-describedby="adminRagMcpSearchEnabledHint" />
              </span>
            </label>
            <label class="admin-setting-row">
              <span class="admin-setting-label">
                <strong>통합 근거 Top-K</strong>
                <small>Wiki와 MCP에서 최종 context에 넣을 근거 수입니다.</small>
              </span>
              <span class="admin-setting-control">
                <span class="admin-aligned-range-control">
                  <input id="adminDocTopKDefaultRange" type="range" min="1" max="50" step="1" value="20" />
                  <input id="adminDocTopKDefault" type="number" min="1" max="50" value="20" aria-describedby="adminDocTopKDefaultHint" />
                </span>
                <span id="adminDocTopKDefaultHint" class="admin-field-hint"></span>
              </span>
            </label>
            <label class="admin-setting-row">
              <span class="admin-setting-label">
                <strong>총 컨텍스트</strong>
                <small>대화와 검색 근거를 합친 전체 입력 문자 예산입니다.</small>
              </span>
              <span class="admin-setting-control">
                <span class="admin-aligned-range-control">
                  <input id="adminContextMaxCharsTotalRange" type="range" min="4000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="64000" />
                  <input id="adminContextMaxCharsTotal" type="number" min="4000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="64000" aria-describedby="adminContextMaxCharsTotalHint" />
                </span>
                <span id="adminContextMaxCharsTotalHint" class="admin-field-hint"></span>
              </span>
            </label>
            <label class="admin-setting-row">
              <span class="admin-setting-label">
                <strong>근거 컨텍스트</strong>
                <small>전체 예산 중 Wiki와 MCP 근거에 사용할 최대 문자 수입니다.</small>
              </span>
              <span class="admin-setting-control">
                <span class="admin-aligned-range-control">
                  <input id="adminContextDocsMaxCharsRange" type="range" min="2000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="52000" />
                  <input id="adminContextDocsMaxChars" type="number" min="2000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="52000" aria-describedby="adminContextDocsMaxCharsHint" />
                </span>
                <span id="adminContextDocsMaxCharsHint" class="admin-field-hint"></span>
              </span>
            </label>
          </div>
          <div class="admin-settings-folders">
            <details class="admin-settings-folder" data-admin-rag-folder="request-budget">
              <summary>
                <span class="admin-settings-folder-copy">
                  <strong>요청 한도</strong>
                  <small>서버가 허용하는 입력 크기를 바꿀 때만 확인합니다.</small>
                </span>
                <span class="admin-settings-folder-meta">1개 설정</span>
                ${adminSettingsFolderChevronHtml()}
              </summary>
              <div class="admin-settings-folder-body">
                <div class="admin-settings-list admin-folder-settings-list">
                  <label class="admin-setting-row">
                    <span class="admin-setting-label">
                      <strong>Upstream max</strong>
                      <small>상위 모델 서버로 전송할 JSON 요청의 최대 크기입니다.</small>
                    </span>
                    <span class="admin-setting-control">
                      <span class="admin-aligned-range-control">
                        <input id="adminUpstreamMaxBytesRange" type="range" min="${MIN_UPSTREAM_MAX_BYTES}" max="${MAX_UPSTREAM_MAX_BYTES}" step="1000" value="${DEFAULT_UPSTREAM_MAX_BYTES}" />
                        <input id="adminUpstreamMaxBytes" type="number" min="${MIN_UPSTREAM_MAX_BYTES}" max="${MAX_UPSTREAM_MAX_BYTES}" step="1000" value="${DEFAULT_UPSTREAM_MAX_BYTES}" aria-describedby="adminUpstreamMaxBytesHint" />
                      </span>
                      <span id="adminUpstreamMaxBytesHint" class="admin-field-hint"></span>
                    </span>
                  </label>
                </div>
              </div>
            </details>
          </div>
        </section>
  `;
}

function adminVectorSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-vector-card">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">EMBEDDING</p>
              <h2>Semantic Vector</h2>
            </div>
          </div>
          <p class="panel-copy admin-section-copy">일상적으로 조정할 검색 기준만 노출하고, 모델 튜닝과 유지보수 정보는 필요할 때 펼칩니다.</p>
          <div class="admin-settings-list admin-vector-settings-list">
            <label class="admin-setting-row admin-switch-setting-row">
              <span class="admin-setting-label">
                <strong>Semantic search</strong>
                <small id="adminWikiSemanticSearchEnabledHint">로컬 embedding 검색은 기본으로 유지됩니다.</small>
              </span>
              <span class="admin-setting-control admin-setting-switch-control">
                <input id="adminWikiSemanticSearchEnabled" class="toggle-switch" type="checkbox" aria-describedby="adminWikiSemanticSearchEnabledHint" disabled />
              </span>
            </label>
            <label class="admin-setting-row">
              <span class="admin-setting-label">
                <strong>Score cutoff</strong>
                <small>Semantic 검색 결과를 포함할 최소 유사도입니다.</small>
              </span>
              <span class="admin-setting-control admin-inline-number-control">
                <input id="adminWikiSemanticScoreThreshold" type="number" min="0" max="1" step="0.01" value="0.7" aria-describedby="adminWikiSemanticScoreThresholdHint" />
                <span id="adminWikiSemanticScoreThresholdHint" class="admin-field-hint">낮출수록 더 많은 근거를 포함합니다.</span>
              </span>
            </label>
          </div>
          <span id="adminVectorNotice" class="notice neutral">Embedding 상태를 준비 중입니다.</span>
          <div id="adminVectorProgress" class="job-progress-status muted" hidden></div>
          <div class="admin-settings-folders admin-vector-folders">
            <details class="admin-settings-folder" data-admin-rag-folder="vector-tuning">
              <summary>
                <span class="admin-settings-folder-copy">
                  <strong>검색 세부 조정</strong>
                  <small>오래된 Wiki 포함 여부와 embedding·rerank 처리량을 조정합니다.</small>
                </span>
                <span class="admin-settings-folder-meta">7개 설정</span>
                ${adminSettingsFolderChevronHtml()}
              </summary>
              <div class="admin-settings-folder-body">
                <div class="admin-settings-list admin-folder-settings-list">
                  <label class="admin-setting-row admin-switch-setting-row admin-risk-setting">
                    <span class="admin-setting-label">
                      <strong>갱신 필요 Wiki 포함</strong>
                      <small id="adminWikiIncludeNeedsRefreshInRagHint">검토 전 콘텐츠가 답변 근거에 포함될 수 있어 일반 사용에는 권장하지 않습니다.</small>
                    </span>
                    <span class="admin-setting-control admin-setting-switch-control">
                      <input id="adminWikiIncludeNeedsRefreshInRag" class="toggle-switch" type="checkbox" aria-describedby="adminWikiIncludeNeedsRefreshInRagHint" />
                    </span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Embedding timeout</strong><small>Embedding 응답을 기다리는 최대 시간입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiEmbeddingTimeoutMs" type="number" min="1000" value="60000" /><span class="admin-control-unit">ms</span></span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Rerank candidates</strong><small>Reranker에 전달할 검색 후보 수입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankCandidateLimit" type="number" min="1" max="100" value="24" /></span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Rerank batch</strong><small>한 번에 처리할 rerank 후보 수입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankBatchSize" type="number" min="1" max="32" value="8" /></span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Rerank max tokens</strong><small>후보 한 건의 최대 토큰 수입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankMaxLength" type="number" min="64" max="2048" value="512" /></span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Rerank timeout</strong><small>Reranker 응답을 기다리는 최대 시간입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankTimeoutMs" type="number" min="1000" value="20000" /><span class="admin-control-unit">ms</span></span>
                  </label>
                  <label class="admin-setting-row">
                    <span class="admin-setting-label"><strong>Rerank weight</strong><small>최종 검색 점수에서 rerank가 차지하는 비율입니다.</small></span>
                    <span class="admin-setting-control admin-setting-value-control"><input id="adminWikiRerankScoreWeight" type="number" min="0" max="1" step="0.05" value="0.8" /></span>
                  </label>
                </div>
              </div>
            </details>
            <details class="admin-settings-folder" data-admin-rag-folder="vector-maintenance">
              <summary>
                <span class="admin-settings-folder-copy">
                  <strong>Vector 유지보수</strong>
                  <small>대기열 처리, 복구, 전체 재색인이 필요할 때 사용합니다.</small>
                </span>
                <span class="admin-settings-folder-meta">4개 작업</span>
                ${adminSettingsFolderChevronHtml()}
              </summary>
              <div class="admin-settings-folder-body">
                <div class="admin-vector-maintenance-actions">
                  <button type="button" class="secondary" id="adminPrewarmEmbeddingBtn">Embedding 준비</button>
                  <button type="button" class="secondary" id="adminDrainVectorSyncBtn">대기열 처리</button>
                  <button type="button" class="secondary" id="adminRebuildVectorIndexBtn">Vector 복구</button>
                  <button type="button" id="adminFullRebuildVectorIndexBtn">전체 재색인</button>
                </div>
                <p class="admin-folder-note">전체 재색인은 기존 vector index를 다시 만들므로 마지막 복구 수단으로 사용하세요.</p>
              </div>
            </details>
            <details class="admin-settings-folder" data-admin-rag-folder="vector-diagnostics">
              <summary>
                <span class="admin-settings-folder-copy">
                  <strong>Vector 진단 정보</strong>
                  <small>모델, 인덱스, 대기열과 최근 embedding 실행 상태를 확인합니다.</small>
                </span>
                <span class="admin-settings-folder-meta">운영 정보</span>
                ${adminSettingsFolderChevronHtml()}
              </summary>
              <div class="admin-settings-folder-body admin-vector-diagnostics-body">
                <div id="adminVectorStatusGrid" class="model-meta-grid admin-vector-status-grid"></div>
              </div>
            </details>
          </div>
        </section>
  `;
}

function adminHistoryReviewHtml() {
  return `
      <section class="panel admin-section-panel admin-history-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">HISTORY</p>
            <h2>대화 히스토리 검토</h2>
          </div>
          <button type="button" id="refreshHistory" class="secondary">갱신</button>
        </div>
        <div id="historyReview" class="admin-history-review">
          <p class="empty-note">히스토리를 불러오는 중입니다.</p>
        </div>
        <pre id="historySummary" class="hidden"></pre>
      </section>
  `;
}

function adminSkillKey(skill) {
  return `${skill?.origin || ''}:${skill?.name || ''}`;
}

function adminSkillByKey(key) {
  const wanted = String(key || '').trim();
  return (Array.isArray(state.adminSkills) ? state.adminSkills : []).find((skill) => adminSkillKey(skill) === wanted) || null;
}

function filteredAdminSkills() {
  const query = String(state.adminSkillQuery || '').trim().toLowerCase();
  const filter = String(state.adminSkillFilter || 'all');
  return (Array.isArray(state.adminSkills) ? state.adminSkills : []).filter((skill) => {
    if (filter === 'builtin' && skill.origin !== 'builtin') return false;
    if (filter === 'user' && skill.origin !== 'user') return false;
    if (filter === 'pack' && skill.origin !== 'pack') return false;
    if (filter === 'disabled' && skill.enabled !== false) return false;
    if (!query) return true;
    return `${skill.name} ${skill.title} ${skill.description}`.toLowerCase().includes(query);
  });
}

function adminSkillRowHtml(skill) {
  const key = adminSkillKey(skill);
  const selected = key === state.adminSelectedSkillKey ? 'active' : '';
  const originClass = skill.origin === 'builtin' ? 'builtin' : skill.origin === 'pack' ? 'pack' : 'user';
  const enabledLabel = skill.enabled === false ? 'Disabled' : 'Enabled';
  const usage = skill.usage || {};
  return `
    <article class="admin-skill-row ${selected}" data-admin-skill-key="${escAttr(key)}">
      <div class="admin-skill-main">
        <strong>${esc(skill.title || skill.name)}</strong>
        <span>${esc(skill.description || 'No description')}</span>
        <div class="admin-skill-meta">
          <span class="pill subtle ${escAttr(originClass)}">${esc(skill.origin || 'unknown')}</span>
          ${skill.packId ? `<span class="pill subtle">${esc(skill.packId)}</span>` : ''}
          <span class="pill subtle">${esc(enabledLabel)}</span>
          ${skill.pinned ? '<span class="pill subtle">pinned</span>' : ''}
          ${skill.hasReferences ? '<span class="pill subtle">files</span>' : ''}
          ${usage.patchCount ? `<span class="pill subtle">patches ${esc(usage.patchCount)}</span>` : ''}
        </div>
      </div>
      <div class="toolbar wrap admin-skill-actions">
        <button type="button" class="secondary slim-btn" data-admin-skill-action="view" data-admin-skill-key="${escAttr(key)}">View</button>
        ${skill.editable ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="edit" data-admin-skill-key="${escAttr(key)}">Edit</button>` : ''}
        ${skill.origin === 'user' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="pin" data-admin-skill-key="${escAttr(key)}">${skill.pinned ? 'Unpin' : 'Pin'}</button>` : ''}
        ${skill.deletable ? `<button type="button" class="secondary danger slim-btn" data-admin-skill-action="delete" data-admin-skill-key="${escAttr(key)}">Delete</button>` : ''}
        ${skill.origin === 'builtin' ? `<button type="button" class="secondary slim-btn" data-admin-skill-action="toggle" data-admin-skill-key="${escAttr(key)}">${skill.enabled === false ? 'Enable' : 'Disable'}</button>` : ''}
      </div>
    </article>
  `;
}

function defaultSkillTemplate() {
  return [
    '---',
    'description: Describe when this skill should be used.',
    '---',
    '',
    '# Skill Title',
    '',
    'Use this skill when the task requires a specific repeatable workflow.',
    '',
    '## Workflow',
    '',
    '1. Inspect the current context.',
    '2. Apply the workflow steps.',
    '3. Verify the result.'
  ].join('\n');
}

function adminSkillEditorHtml() {
  const editor = state.adminSkillEditor;
  if (!editor) {
    return `
      <div class="admin-skill-editor-empty">
        <p class="empty-note">Select a skill to view it, or create/import a user skill.</p>
      </div>
    `;
  }
  const editable = editor.mode === 'create' || editor.mode === 'edit';
  const title = editor.mode === 'create'
    ? 'New user skill'
    : `${editor.origin || 'skill'}:${editor.name || ''}`;
  return `
    <div class="admin-skill-editor-head">
      <div>
        <p class="eyebrow">SKILL DOCUMENT</p>
        <h3>${esc(title)}</h3>
      </div>
      <div class="toolbar wrap">
        ${editor.origin === 'user' && editor.mode !== 'edit' ? '<button type="button" class="secondary" data-admin-skill-action="edit-selected">Edit</button>' : ''}
        ${editable ? '<button type="button" class="secondary" data-admin-skill-action="cancel-edit">Cancel</button><button type="button" data-admin-skill-action="save">Save</button>' : ''}
      </div>
    </div>
    <label class="field">
      <span>Skill name</span>
      <input id="adminSkillNameInput" value="${escAttr(editor.name || '')}" ${editor.mode === 'create' ? '' : 'disabled'} placeholder="skill-name" />
    </label>
    ${editor.mode === 'create' ? `
      <label class="field checkbox-field">
        <span>Overwrite existing user skill</span>
        <input id="adminSkillOverwriteInput" type="checkbox" />
      </label>
    ` : ''}
    <label class="field admin-skill-content-field">
      <span>SKILL.md</span>
      <textarea id="adminSkillContentInput" ${editable ? '' : 'readonly'} spellcheck="false">${esc(editor.content || '')}</textarea>
    </label>
  `;
}

function adminSkillPackSummaryHtml() {
  const packs = Array.isArray(state.adminSkillPacks) ? state.adminSkillPacks : [];
  const superpowers = packs.find((pack) => pack.id === 'superpowers') || {
    id: 'superpowers',
    name: 'superpowers',
    installed: false,
    skillCount: 0,
    version: '',
    commit: ''
  };
  const installed = superpowers.installed === true;
  const busy = state.adminSkillPackBusy === true;
  return `
    <div class="admin-skill-pack-strip">
      <div>
        <p class="eyebrow">SKILL PACK</p>
        <strong>Superpowers</strong>
        <span>${installed
          ? `${formatNumber(superpowers.skillCount || 0)} skills${superpowers.version ? ` · v${esc(superpowers.version)}` : ''}${superpowers.commit ? ` · ${esc(superpowers.commit)}` : ''}`
          : 'Not installed'}</span>
      </div>
      <button type="button" class="secondary" data-admin-skill-action="install-superpowers" ${busy ? 'disabled' : ''}>${installed ? 'Update Superpowers' : 'Install Superpowers'}</button>
    </div>
  `;
}

function adminSkillsHtml() {
  return `
    <section class="panel admin-section-panel admin-skills-panel">
      <div class="admin-panel-head">
        <div>
          <p class="eyebrow">AGENTIC SKILLS</p>
          <h2>Skills</h2>
        </div>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-admin-skill-action="refresh">Refresh</button>
          <button type="button" class="secondary" data-admin-skill-action="import">Import folder</button>
          <button type="button" data-admin-skill-action="new">New skill</button>
        </div>
      </div>
      <div id="adminSkillPackMount">${adminSkillPackSummaryHtml()}</div>
      <div class="admin-skill-controls">
        <label class="field compact-field">
          <span>Search</span>
          <input id="adminSkillQuery" value="${escAttr(state.adminSkillQuery || '')}" placeholder="Search skills" />
        </label>
        <label class="field compact-field">
          <span>Filter</span>
          <select id="adminSkillFilter">
            ${['all', 'builtin', 'user', 'pack', 'disabled'].map((value) => `<option value="${value}" ${state.adminSkillFilter === value ? 'selected' : ''}>${value}</option>`).join('')}
          </select>
        </label>
      </div>
      <span id="adminSkillsNotice" class="notice ${state.adminSkillsError ? 'danger' : state.adminSkillsLoading ? 'warning' : 'neutral'}">${esc(state.adminSkillsError || (state.adminSkillsLoading ? 'Loading skills...' : `${formatNumber((state.adminSkills || []).length)} skills loaded`))}</span>
      <div class="admin-skills-layout">
        <div id="adminSkillList" class="admin-skill-list"></div>
        <div id="adminSkillEditor" class="admin-skill-editor"></div>
      </div>
    </section>
  `;
}

function renderAdminSkills() {
  const list = document.getElementById('adminSkillList');
  const editor = document.getElementById('adminSkillEditor');
  const notice = document.getElementById('adminSkillsNotice');
  const query = document.getElementById('adminSkillQuery');
  const filter = document.getElementById('adminSkillFilter');
  const packMount = document.getElementById('adminSkillPackMount');
  if (packMount) packMount.innerHTML = adminSkillPackSummaryHtml();
  if (query && query.value !== state.adminSkillQuery) query.value = state.adminSkillQuery || '';
  if (filter && filter.value !== state.adminSkillFilter) filter.value = state.adminSkillFilter || 'all';
  if (notice) {
    notice.className = `notice ${state.adminSkillsError ? 'danger' : state.adminSkillsLoading ? 'warning' : 'neutral'}`;
    notice.textContent = state.adminSkillsError || (state.adminSkillsLoading ? 'Loading skills...' : `${formatNumber((state.adminSkills || []).length)} skills loaded`);
  }
  if (list) {
    const rows = filteredAdminSkills();
    list.innerHTML = rows.length
      ? rows.map(adminSkillRowHtml).join('')
      : '<p class="empty-note">No skills match the current filter.</p>';
  }
  if (editor) editor.innerHTML = adminSkillEditorHtml();
}

function defaultAgenticMcpSettings() {
  return {
    enabled: false,
    discoveryTimeoutMs: 5000,
    callTimeoutMs: 300000,
    cacheTtlMs: 30000,
    servers: []
  };
}

function adminAgenticMcpJson(cfg) {
  if (state.adminAgenticMcpJsonDraft) return state.adminAgenticMcpJsonDraft;
  try {
    return JSON.stringify(cfg?.mcp || defaultAgenticMcpSettings(), null, 2);
  } catch {
    return JSON.stringify(defaultAgenticMcpSettings(), null, 2);
  }
}

function adminAgenticMcpSecretWarning() {
  const text = state.adminAgenticMcpJsonDraft || adminAgenticMcpJson(currentConfig()?.agentic || {});
  try {
    const parsed = JSON.parse(String(text || '{}'));
    const servers = Array.isArray(parsed?.servers) ? parsed.servers : [];
    const secretKeys = [];
    for (const server of servers) {
      const id = String(server?.id || server?.name || 'server').trim() || 'server';
      const env = server?.env && typeof server.env === 'object' && !Array.isArray(server.env) ? server.env : {};
      for (const key of Object.keys(env)) {
        if (/(token|secret|password|passwd|api[_-]?key|bearer|credential|auth)/i.test(key)) {
          secretKeys.push(`${id}.${key}`);
        }
      }
    }
    return secretKeys.length
      ? `Secret-like MCP env key: ${secretKeys.slice(0, 4).join(', ')}. Prefer envFromHost.`
      : '';
  } catch {
    return '';
  }
}

function updateAdminMcpSecretWarning() {
  const warning = adminAgenticMcpSecretWarning();
  const el = document.getElementById('adminAgenticMcpSecretWarning');
  if (!el) return;
  el.textContent = warning;
  el.hidden = !warning;
  el.classList.toggle('hidden', !warning);
}

function adminAgenticMcpStatusHtml() {
  const status = state.adminAgenticMcpStatus || {};
  const servers = Array.isArray(status.servers) ? status.servers : [];
  const busyText = state.adminAgenticMcpBusy ? 'MCP 작업 중...' : '';
  const errorText = state.adminAgenticMcpError || '';
  const notice = errorText || busyText || (status.enabled ? `${servers.length} MCP server(s)` : 'MCP disabled or not configured');
  const tone = errorText ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : status.enabled ? 'neutral' : 'warning';
  return `
    <div class="admin-mcp-status">
      <span class="notice ${tone}">${esc(notice)}</span>
      <div class="admin-skill-list">
        ${servers.length ? servers.map((server) => `
          <article class="admin-skill-row">
            <div class="admin-skill-row-main">
              <strong>${esc(server.title || server.id || '')}</strong>
              <small>${esc(server.warm ? 'warm' : 'cold')} · discovery ${esc(Number(server.lastDiscoveryMs || 0))}ms · call ${esc(Number(server.lastCallMs || 0))}ms · restarts ${esc(Number(server.restartCount || 0))}</small>
              <span>${esc(server.available ? 'available' : 'unavailable')} · tools ${esc(server.tools || 0)} · resources ${esc(server.resources || 0)} · templates ${esc(server.resourceTemplates || 0)} · prompts ${esc(server.prompts || 0)}</span>
              ${server.lastError || server.error ? `<small>${esc(server.lastError || server.error)}</small>` : ''}
              ${server.stderr ? `<small>${esc(server.stderr)}</small>` : ''}
            </div>
          </article>
        `).join('') : '<p class="empty-note">No MCP server status loaded.</p>'}
      </div>
    </div>
  `;
}

function adminMcpConfig() {
  return currentConfig()?.agentic?.mcp || defaultAgenticMcpSettings();
}

function adminMcpServersFromConfig() {
  return Array.isArray(adminMcpConfig().servers) ? adminMcpConfig().servers : [];
}

function adminMcpStatusById() {
  const map = new Map();
  const servers = Array.isArray(state.adminAgenticMcpStatus?.servers) ? state.adminAgenticMcpStatus.servers : [];
  servers.forEach((server) => {
    const id = String(server?.id || '').trim();
    if (id) map.set(id, server);
  });
  return map;
}

function adminMcpInstalledRows() {
  const installations = state.adminAgenticMcpInstallations || {};
  const installed = Array.isArray(installations.installed) ? installations.installed : [];
  const byId = new Map(installed.map((row) => [String(row.id || ''), row]));
  const statusById = adminMcpStatusById();
  const rows = adminMcpServersFromConfig().map((server) => {
    const id = String(server?.id || server?.name || '').trim();
    return {
      ...(byId.get(id) || {}),
      ...server,
      id,
      title: String(server?.title || server?.label || id),
      status: statusById.get(id) || null
    };
  });
  const seen = new Set(rows.map((row) => row.id).filter(Boolean));
  installed.forEach((server) => {
    const id = String(server?.id || server?.name || '').trim();
    if (!id || seen.has(id)) return;
    rows.push({
      ...server,
      id,
      title: String(server?.title || server?.label || id),
      status: statusById.get(id) || null
    });
    seen.add(id);
  });
  return rows;
}

function adminMcpStatusLabel(row) {
  if (state.adminAgenticMcpBusy && (!state.adminAgenticMcpSelectedServerId || state.adminAgenticMcpSelectedServerId === row.id)) {
    return { text: 'testing', tone: 'warning' };
  }
  if (row.enabled !== true) return { text: 'disabled', tone: 'warning' };
  if (!adminMcpConfig().enabled && state.adminAgenticMcpInstallations?.enabled !== true) return { text: 'registered', tone: 'warning' };
  if (!row.status) return { text: 'registered', tone: 'neutral' };
  if (row.status.available === true) return { text: 'available', tone: 'good' };
  return { text: 'error', tone: 'danger' };
}

function adminMcpMetricLine(row) {
  const status = row.status || {};
  if (status.available === true) {
    return `tools ${status.tools || 0} · resources ${status.resources || 0} · templates ${status.resourceTemplates || 0} · prompts ${status.prompts || 0}`;
  }
  return status.error || (row.enabled === true ? 'Registered, not tested yet' : 'Disabled');
}

function adminMcpInstalledRowHtml(row) {
  const status = adminMcpStatusLabel(row);
  const selected = state.adminAgenticMcpSelectedServerId === row.id;
  return `
    <article class="admin-mcp-row ${selected ? 'active' : ''}" data-admin-mcp-row="${escAttr(row.id)}">
      <div class="admin-mcp-row-main">
        <div class="admin-mcp-row-title">
          <strong>${esc(row.title || row.id)}</strong>
          <span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>
          ${row.managed ? '<span class="admin-mcp-managed">managed</span>' : ''}
        </div>
        <span>${esc(adminMcpMetricLine(row))}</span>
        ${row.status?.stderr ? `<small>${esc(row.status.stderr)}</small>` : ''}
      </div>
      <div class="toolbar wrap">
        <button type="button" class="secondary" data-admin-mcp-action="test" data-admin-mcp-server-id="${escAttr(row.id)}">Test</button>
        <button type="button" class="secondary" data-admin-mcp-action="toggle-server" data-admin-mcp-server-id="${escAttr(row.id)}" data-admin-mcp-enabled="${row.enabled === true ? 'false' : 'true'}">${row.enabled === true ? 'Disable' : 'Enable'}</button>
        <button type="button" class="secondary" data-admin-mcp-action="details" data-admin-mcp-server-id="${escAttr(row.id)}">Details</button>
        <button type="button" class="danger" data-admin-mcp-action="remove" data-admin-mcp-server-id="${escAttr(row.id)}">Remove</button>
      </div>
    </article>
  `;
}

function adminMcpManualFormHtml() {
  if (!state.adminAgenticMcpManualOpen) return '';
  return `
    <section class="panel admin-section-panel admin-mcp-manual-panel">
      <div class="admin-panel-head">
        <div>
          <p class="eyebrow">MANUAL</p>
          <h2>Generic stdio MCP</h2>
        </div>
        <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">Close</button>
      </div>
      <div class="field-grid two">
        <label class="field">
          <span>Server id</span>
          <input id="adminMcpManualId" placeholder="local_docs" />
        </label>
        <label class="field">
          <span>Title</span>
          <input id="adminMcpManualTitle" placeholder="Local Docs MCP" />
        </label>
        <label class="field">
          <span>Command</span>
          <input id="adminMcpManualCommand" placeholder="node" />
        </label>
        <label class="field">
          <span>CWD</span>
          <input id="adminMcpManualCwd" placeholder="optional working directory" />
        </label>
        <label class="field">
          <span>Args (one per line)</span>
          <textarea id="adminMcpManualArgs" rows="4" spellcheck="false" placeholder="tools/mcp-server.js"></textarea>
        </label>
        <label class="field">
          <span>envFromHost (one per line)</span>
          <textarea id="adminMcpManualEnvFromHost" rows="4" spellcheck="false" placeholder="PATH"></textarea>
        </label>
        <label class="field checkbox-field">
          <span>Auto approve read-only tools</span>
          <input id="adminMcpManualAutoApprove" type="checkbox" />
        </label>
      </div>
      <div class="toolbar wrap">
        <button type="button" data-admin-mcp-action="save-manual">Add MCP server</button>
      </div>
    </section>
  `;
}

function adminMcpManifestFormHtml() {
  if (!state.adminAgenticMcpManifestOpen) return '';
  const fallback = JSON.stringify({
    'chrome-devtools': {
      command: 'npx',
      args: ['-y', 'chrome-devtools-mcp@latest']
    }
  }, null, 2);
  return `
    <section class="panel admin-section-panel admin-mcp-manifest-panel">
      <div class="admin-panel-head">
        <div>
          <p class="eyebrow">MANIFEST</p>
          <h2>MCP Manifest</h2>
        </div>
        <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">Close</button>
      </div>
      <label class="field">
        <span>Manifest JSON</span>
        <textarea id="adminMcpManifestJson" rows="8" spellcheck="false">${esc(state.adminAgenticMcpManifestDraft || fallback)}</textarea>
      </label>
      <div class="toolbar wrap">
        <button type="button" data-admin-mcp-action="install-manifest">Install manifest</button>
      </div>
    </section>
  `;
}

function adminMcpSelectedRow() {
  const rows = adminMcpInstalledRows();
  if (!rows.length) return null;
  const selected = rows.find((row) => row.id === state.adminAgenticMcpSelectedServerId);
  return selected || rows[0];
}

function adminMcpRowById(serverId) {
  const id = String(serverId || '').trim();
  if (!id) return null;
  return adminMcpInstalledRows().find((row) => String(row.id || '').trim() === id) || null;
}

function adminMcpDetailsHtml() {
  const row = adminMcpSelectedRow();
  const status = row ? adminMcpStatusLabel(row) : { text: 'none', tone: 'neutral' };
  return `
    <section class="panel admin-section-panel admin-mcp-details-panel">
      <div class="admin-panel-head">
        <div>
          <p class="eyebrow">DETAILS</p>
          <h2>${esc(row ? (row.title || row.id) : 'No MCP selected')}</h2>
        </div>
        ${row ? `<span class="admin-overview-badge ${escAttr(status.tone)}">${esc(status.text)}</span>` : ''}
      </div>
      ${row ? `
        <div class="admin-mcp-detail-grid">
          <span><strong>id</strong>${esc(row.id || '')}</span>
          <span><strong>command</strong>${esc(row.command || '')}</span>
          <span><strong>args</strong>${esc((row.args || []).join(' '))}</span>
          <span><strong>cwd</strong>${esc(row.cwd || '')}</span>
          <span><strong>envFromHost</strong>${esc((row.envFromHost || row.env_from_host || []).join(', ') || '-')}</span>
          <span><strong>discoveryTimeoutMs</strong>${esc(row.discoveryTimeoutMs || row.discovery_timeout_ms || adminMcpConfig().discoveryTimeoutMs || 5000)}</span>
          <span><strong>autoApproveReadOnly</strong>${esc(row.autoApproveReadOnly === true || row.auto_approve_read_only === true ? 'true' : 'false')}</span>
        </div>
      ` : '<p class="empty-note">Install or add an MCP server to see details.</p>'}
      <details class="admin-mcp-advanced">
        <summary>Advanced JSON</summary>
        ${(() => {
          const warning = adminAgenticMcpSecretWarning();
          return `<span id="adminAgenticMcpSecretWarning" class="admin-field-hint ${warning ? '' : 'hidden'}" ${warning ? '' : 'hidden'}>${esc(warning)}</span>`;
        })()}
        <label class="field">
          <span>MCP JSON</span>
          <textarea id="adminAgenticMcpJson" rows="14" spellcheck="false">${esc(adminAgenticMcpJson(currentConfig()?.agentic || {}))}</textarea>
        </label>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-admin-mcp-action="save-json">Save JSON</button>
        </div>
      </details>
    </section>
  `;
}

function adminMcpManagementHtml() {
  const cfg = adminMcpConfig();
  const rows = adminMcpInstalledRows();
  const mcpEnabled = cfg.enabled === true || state.adminAgenticMcpInstallations?.enabled === true;
  const notice = state.adminAgenticMcpError
    || (state.adminAgenticMcpBusy ? 'MCP 작업 중...' : `${rows.length} installed MCP server(s)`);
  const tone = state.adminAgenticMcpError ? 'danger' : state.adminAgenticMcpBusy ? 'warning' : 'neutral';
  return `
    <div class="admin-mcp-layout">
      <section class="panel admin-section-panel admin-mcp-control-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">MCP</p>
            <h2>MCP Management</h2>
          </div>
          <div class="toolbar wrap">
            <label class="field checkbox-field admin-mcp-enabled-field">
              <span>MCP enabled</span>
              <input id="adminAgenticMcpEnabled" type="checkbox" ${mcpEnabled ? 'checked' : ''} data-admin-mcp-enabled-toggle />
            </label>
            <button type="button" class="secondary" data-admin-mcp-action="reload">Reload all</button>
            <button type="button" class="secondary" data-admin-mcp-action="toggle-manifest">${state.adminAgenticMcpManifestOpen ? 'Hide manifest' : 'Install manifest'}</button>
            <button type="button" class="secondary" data-admin-mcp-action="toggle-manual">${state.adminAgenticMcpManualOpen ? 'Hide stdio form' : 'Add stdio server'}</button>
            <button type="button" data-admin-mcp-action="import-zip">Import MCP ZIP</button>
          </div>
        </div>
        <span class="notice ${tone}">${esc(notice)}</span>
      </section>
      <section class="panel admin-section-panel admin-mcp-installed-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">INSTALLED</p>
            <h2>Installed MCP</h2>
          </div>
          <button type="button" class="secondary" data-admin-mcp-action="refresh">Refresh</button>
        </div>
        <div class="admin-mcp-list">
          ${rows.length ? rows.map(adminMcpInstalledRowHtml).join('') : '<p class="empty-note">No MCP servers installed yet.</p>'}
        </div>
      </section>
      ${adminMcpManifestFormHtml()}
      ${adminMcpManualFormHtml()}
      ${adminMcpDetailsHtml()}
    </div>
  `;
}

function renderAdminMcpPanel() {
  const panel = document.querySelector('[data-admin-section-panel="mcp"]');
  if (!panel) return;
  const advancedOpen = Boolean(panel.querySelector('.admin-mcp-advanced')?.open);
  panel.innerHTML = adminMcpManagementHtml();
  const advanced = panel.querySelector('.admin-mcp-advanced');
  if (advanced && advancedOpen) advanced.open = true;
}

function renderAdminMcpUi() {
  renderAdminMcpPanel();
  renderAdminUi();
}

function adminAgenticToolsHtml() {
  const cfg = currentConfig()?.agentic || {};
  const diag = state.adminAgenticToolDiagnostics || {};
  const python = diag.python || {};
  const processes = Array.isArray(state.adminAgenticProcesses) ? state.adminAgenticProcesses : [];
  return `
      <section class="panel admin-section-panel admin-agentic-tools-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">AGENTIC TOOLS</p>
            <h2>Tool Policy</h2>
          </div>
          <div class="toolbar wrap">
            <button type="button" class="secondary" data-admin-agentic-tool-action="refresh">Refresh</button>
          </div>
        </div>
        <span id="adminAgenticToolsNotice" class="notice ${state.adminAgenticToolError ? 'danger' : state.adminAgenticToolLoading ? 'warning' : 'neutral'}">${esc(state.adminAgenticToolError || (state.adminAgenticToolLoading ? 'Loading agentic tools...' : 'Agentic tool settings ready'))}</span>
        <div class="field-grid two">
          <label class="field">
            <span>Tool output max bytes</span>
            <input id="adminAgenticToolOutputMaxBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.maxBytes || 100000)}" />
          </label>
          <label class="field">
            <span>Persist result over bytes</span>
            <input id="adminAgenticToolPersistOverBytes" type="number" min="1000" value="${escAttr(cfg.toolOutput?.persistOverBytes || 60000)}" />
          </label>
          <label class="field">
            <span>Approval mode</span>
            <select id="adminAgenticApprovalMode">
              ${['manual', 'smart', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.approvals?.mode || 'manual') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>Approval timeout(ms)</span>
            <input id="adminAgenticApprovalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.approvals?.timeoutMs || 300000)}" />
          </label>
          <label class="field checkbox-field">
            <span>Always allow approvals</span>
            <input id="adminAgenticAlwaysAllow" type="checkbox" ${cfg.approvals?.alwaysAllow === true ? 'checked' : ''} />
          </label>
          <label class="field">
            <span>Terminal backend</span>
            <select id="adminAgenticTerminalBackend">
              ${['local', 'docker', 'singularity'].map((mode) => `<option value="${mode}" ${String(cfg.terminal?.backend || 'local') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
            </select>
          </label>
          <label class="field">
            <span>Terminal timeout(ms)</span>
            <input id="adminAgenticTerminalTimeoutMs" type="number" min="1000" value="${escAttr(cfg.terminal?.defaultTimeoutMs || 300000)}" />
          </label>
          <label class="field">
            <span>Python executable</span>
            <input id="adminAgenticPythonPath" value="${escAttr(cfg.codeExecution?.pythonPath || '')}" placeholder="auto" />
            <span class="admin-field-hint">${esc(python.available ? `Detected: ${python.executable}` : 'Python 3 not detected')}</span>
          </label>
          <label class="field">
            <span>Code execution mode</span>
            <select id="adminAgenticCodeMode">
              ${['project', 'strict'].map((mode) => `<option value="${mode}" ${String(cfg.codeExecution?.mode || 'project') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
            </select>
          </label>
          <label class="field checkbox-field">
            <span>skill_manage enabled</span>
            <input id="adminAgenticSkillManageEnabled" type="checkbox" ${(cfg.skills?.skillManageEnabled !== false) ? 'checked' : ''} />
          </label>
          <label class="field">
            <span>Skill guard</span>
            <select id="adminAgenticSkillGuardMode">
              ${['strict', 'trusted', 'off'].map((mode) => `<option value="${mode}" ${String(cfg.skills?.guardMode || 'strict') === mode ? 'selected' : ''}>${mode}</option>`).join('')}
            </select>
          </label>
        </div>
      </section>
      <section class="panel admin-section-panel admin-agentic-process-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">BACKGROUND</p>
            <h2>Processes</h2>
          </div>
          <button type="button" class="secondary" data-admin-agentic-tool-action="processes">Reload</button>
        </div>
        <div class="admin-skill-list">
          ${processes.length ? processes.map((proc) => `
            <article class="admin-skill-row">
              <div class="admin-skill-row-main">
                <strong>${esc(proc.id || '')}</strong>
                <span>${esc(proc.status || '')} · pid ${esc(proc.pid || '-')}</span>
                <small>${esc(proc.command || '')}</small>
              </div>
              <div class="admin-skill-actions">
                <button type="button" class="secondary danger" data-admin-process-kill="${escAttr(proc.id || '')}" ${proc.status === 'running' ? '' : 'disabled'}>Kill</button>
              </div>
            </article>
          `).join('') : '<p class="empty-note">No background processes.</p>'}
        </div>
      </section>
  `;
}

function adminAdvancedSettingsHtml() {
  return `
      <div id="adminAdvancedSections" class="admin-advanced-zone">
        <div class="admin-advanced-grid admin-config-grid">
          <section class="panel admin-section-panel admin-advanced-panel" data-admin-advanced-block="retrieval">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">RETRIEVAL</p>
                <h2>검색 문맥 배치</h2>
              </div>
            </div>
            <p class="panel-copy">검색된 Wiki 근거가 모델 입력에 들어가는 마지막 순서를 조정합니다.</p>
            <div class="field-grid">
              <label class="field checkbox-field admin-advanced-toggle">
                <span>Reverse Packing</span>
                <input id="adminReversePacking" type="checkbox" aria-describedby="adminReversePackingHint" />
                <span id="adminReversePackingHint" class="admin-field-hint">켜면 관련도가 높은 근거가 입력의 뒤쪽에 오도록 순서를 뒤집습니다. 긴 문맥에서 핵심 근거를 모델이 놓치는 현상을 줄이기 위한 기본 권장값입니다.</span>
              </label>
            </div>
          </section>

          <section class="panel admin-section-panel admin-advanced-panel" data-admin-advanced-block="runtime">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">RUNTIME</p>
                <h2>응답 대기와 로그 보관</h2>
              </div>
            </div>
            <p class="panel-copy">느린 모델의 응답 대기 시간과 로컬 진단 로그의 상세도·보관량을 관리합니다.</p>
            <div class="field-grid two">
              <label class="field">
                <span>API 응답 제한 시간</span>
                <div class="admin-unit-input">
                  <input id="adminUpstreamTimeoutMs" type="number" min="1" value="900000" aria-describedby="adminUpstreamTimeoutMsHint" />
                  <span class="admin-unit-pill">ms</span>
                </div>
                <span id="adminUpstreamTimeoutMsHint" class="admin-field-hint">upstream 응답이나 다음 스트림 청크를 기다리는 idle 한도입니다. 청크마다 갱신되며 기본값 900,000ms는 15분입니다. Agentic 단일 모델 호출의 전체 상한은 30분 이상으로 별도 적용됩니다.</span>
              </label>
              <label class="field">
                <span>로그 상세 수준</span>
                <select id="adminLogLevel" aria-describedby="adminLogLevelHint">
                  <option value="OFF">OFF · 기록 안 함</option>
                  <option value="ERROR">ERROR · 오류만</option>
                  <option value="INFO">INFO · 일반 운영</option>
                  <option value="DEBUG">DEBUG · 상세 진단</option>
                </select>
                <span id="adminLogLevelHint" class="admin-field-hint">DEBUG는 문제 분석에 유용하지만 로그가 더 빠르게 늘어납니다.</span>
              </label>
              <label class="field">
                <span>로그 파일당 최대 크기</span>
                <div class="admin-unit-input">
                  <input id="adminLogRotateMaxBytes" type="number" min="1" step="1" value="20" aria-describedby="adminLogRotateMaxBytesHint" />
                  <span class="admin-unit-pill">MB</span>
                </div>
                <span id="adminLogRotateMaxBytesHint" class="admin-field-hint"></span>
              </label>
              <label class="field">
                <span>로그 보관 세대</span>
                <input id="adminLogRotateMaxFiles" type="number" min="1" value="5" aria-describedby="adminLogRotateMaxFilesHint" />
                <span id="adminLogRotateMaxFilesHint" class="admin-field-hint">로그 회전 시 보관 한도로 사용할 파일 수입니다. 값이 작을수록 오래된 로그를 더 빨리 제거합니다.</span>
              </label>
            </div>
          </section>
        </div>
      </div>
  `;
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

function canonicalAgenticCommandName(value) {
  const key = String(value || '').trim().toLowerCase();
  return AGENTIC_COMMAND_ALIASES[key] || '';
}

function agenticCommandFromPrompt(value) {
  const raw = String(value || '');
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('/')) return null;
  const match = trimmed.match(/^\/([A-Za-z0-9_-]+|[\u3131-\uD79D]+)(?:\s+([\s\S]*))?$/);
  if (!match) return null;
  const command = canonicalAgenticCommandName(match[1]);
  if (!command) return null;
  return {
    command,
    label: AGENTIC_COMMAND_LABELS[command] || command,
    token: `/${match[1]}`,
    prompt: String(match[2] || '').trim()
  };
}

function normalizeAgenticCommandForDisplay(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const command = canonicalAgenticCommandName(value) || String(value || '').trim().toLowerCase();
    if (!AGENTIC_COMMAND_LABELS[command]) return null;
    return {
      command,
      label: AGENTIC_COMMAND_LABELS[command],
      token: AGENTIC_COMMAND_TOKENS[command] || ''
    };
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const command = canonicalAgenticCommandName(value.command || value.name || value.mode);
  if (!command) return null;
  return {
    ...value,
    command,
    label: AGENTIC_COMMAND_LABELS[command] || command,
    token: value.token || AGENTIC_COMMAND_TOKENS[command] || ''
  };
}

function agenticCommandFromRun(run) {
  if (!run || typeof run !== 'object') return null;
  const explicit = normalizeAgenticCommandForDisplay(
    run.agenticCommand ||
    run.agentic_command ||
    run.slashCommand ||
    run.slash_command ||
    run.metadata?.agentic?.command ||
    run.command
  );
  if (explicit) return explicit;
  return agenticCommandFromPrompt(run.prompt || run.task || run.rawPrompt || run.raw_prompt);
}

function agenticRunDisplayPrompt(run) {
  if (!run || typeof run !== 'object') return '';
  const prompt = String(run.prompt || run.task || '').trim();
  const parsed = agenticCommandFromPrompt(prompt);
  return parsed ? parsed.prompt : prompt;
}

function renderAgenticCommandBadge(run, options: any = {}) {
  const command = normalizeAgenticCommandForDisplay(run) || agenticCommandFromRun(run);
  if (!command) return '';
  const label = command.label || command.command;
  const token = command.token || AGENTIC_COMMAND_TOKENS[command.command] || '';
  const compact = options.compact === true ? ' compact' : '';
  const title = token ? `${label} ${token}` : label;
  return `<span class="agentic-command-badge${compact}" title="${escAttr(title)}">${esc(label)}</span>`;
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
        const token = AGENTIC_COMMAND_TOKENS[item.command] || '';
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
  const token = AGENTIC_COMMAND_TOKENS[command];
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

function agenticRunTitle(run) {
  if (!run || typeof run !== 'object') return '제목 없는 실행';
  const prompt = agenticRunDisplayPrompt(run);
  if (prompt) return clipConversationText(prompt.replace(/\s+/g, ' '), 86);
  const command = agenticCommandFromRun(run);
  if (command?.label) return `${command.label} 작업`;
  const answer = String(run.finalText || run.summary || '').trim();
  if (answer) return clipConversationText(answer.replace(/\s+/g, ' '), 86);
  return '제목 없는 실행';
}

function agenticRunTimeLabel(value) {
  if (!value) return '';
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function agenticRunIdValue(run, fallback = '') {
  return String(run?.runId || run?.run_id || fallback || '').trim();
}

function agenticRunThreadId(run) {
  return String(run?.threadId || run?.thread_id || '').trim();
}

function agenticRunWorkspaceId(run) {
  return String(run?.workspaceId || run?.workspace_id || '').trim();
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

function agenticMergeableDeltaEvent(event) {
  const type = String(event?.type || event?.event || '').trim();
  return ['reasoning_delta', 'text_delta', 'step_text_delta', 'section_delta', 'tool_call_delta', 'tool_delta'].includes(type);
}

function agenticAlwaysRetainEvent(event) {
  const type = String(event?.type || event?.event || '').trim();
  return [
    'tool_result',
    'todo_snapshot',
    'approval_required',
    'approval_approved',
    'approval_rejected',
    'approval_error',
    'approval_continuation',
    'approval_continuation_error',
    'model_step',
    'runtime_error',
    'runtime_retry',
    'context_compression',
    'stream_error',
    'recovery',
    'recovery_limit',
    'run_start',
    'run_completed',
    'run_failed',
    'run_error',
    'run_cancel',
    'run_cancel_error',
    'run_waiting_approval',
    'private_runtime_done'
  ].includes(type);
}

function trimAgenticEventRows(rows, limit = 240) {
  const source = Array.isArray(rows) ? rows : [];
  const max = Math.max(20, Number(limit || 240));
  if (source.length <= max) return source;
  let removable = source.length - max;
  const kept = [];
  for (const row of source) {
    if (removable > 0 && !agenticAlwaysRetainEvent(row)) {
      removable -= 1;
      continue;
    }
    kept.push(row);
  }
  return kept.length > max ? kept.slice(-max) : kept;
}

function agenticDeltaMergeKey(event) {
  const type = String(event?.type || event?.event || '').trim();
  const step = Number(event?.step || 0) || 0;
  const section = String(event?.section || event?.message || '').trim();
  const callId = String(event?.callId || event?.call_id || '').trim();
  const streamName = String(event?.output?.stream || '').trim();
  return `${type}:${step}:${callId}:${streamName}:${section}`;
}

function mergeAgenticRunEventList(events, event) {
  const rows = Array.isArray(events) ? [...events] : [];
  if (!agenticMergeableDeltaEvent(event)) return trimAgenticEventRows([...rows, event], 240);
  const key = agenticDeltaMergeKey(event);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!agenticMergeableDeltaEvent(row) || agenticDeltaMergeKey(row) !== key) continue;
    const merged = { ...row };
    if (String(event.type || '') === 'reasoning_delta') {
      merged.reasoning = appendAgenticReasoningChunk(String(row.reasoning || row.reasoning_content || row.text || row.delta || ''), String(event.reasoning || event.reasoning_content || event.text || event.delta || ''));
      delete merged.text;
      delete merged.delta;
    } else if (String(event.type || '') === 'tool_call_delta') {
      const previousInput = row.input && typeof row.input === 'object' ? row.input : {};
      const nextInput = event.input && typeof event.input === 'object' ? event.input : {};
      const previousPreview = String(previousInput.argumentsPreview || '');
      const nextDelta = String(nextInput.argumentsDelta || nextInput.argumentsPreview || '');
      merged.tool = String(event.tool || row.tool || '');
      merged.callId = String(event.callId || row.callId || '');
      merged.input = {
        ...previousInput,
        ...nextInput,
        argumentsPreview: `${previousPreview}${nextDelta}`.slice(-1200)
      };
    } else if (String(event.type || '') === 'tool_delta') {
      const previousOutput = row.output && typeof row.output === 'object' ? row.output : {};
      const nextOutput = event.output && typeof event.output === 'object' ? event.output : {};
      merged.tool = String(event.tool || row.tool || '');
      merged.callId = String(event.callId || row.callId || '');
      merged.output = {
        ...previousOutput,
        ...nextOutput,
        text: `${String(previousOutput.text || '')}${String(nextOutput.text || event.text || '')}`.slice(-20000)
      };
    } else {
      merged.text = `${String(row.text || row.delta || '')}${String(event.text || event.delta || '')}`;
      delete merged.delta;
    }
    rows[index] = merged;
    return trimAgenticEventRows(rows, 240);
  }
  return trimAgenticEventRows([...rows, event], 240);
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

function mergeAgenticFinalEventList(currentEvents, returnedEvents) {
  const incoming = Array.isArray(returnedEvents)
    ? returnedEvents.filter((event) => event && typeof event === 'object')
    : [];
  const current = Array.isArray(currentEvents)
    ? currentEvents.filter((event) => event && typeof event === 'object')
    : [];
  return mergeAgenticEventListsPreservingLocal(current, incoming);
}

function agenticEventFingerprint(event) {
  try {
    return JSON.stringify(event);
  } catch {
    return String(event || '');
  }
}

function agenticTerminalErrorMergeKey(event) {
  const type = String(event?.type || event?.event || '').trim();
  if (!['stream_error', 'run_error'].includes(type)) return '';
  const message = String(event?.message || event?.error || event?.output?.error || event?.output?.message || '').trim();
  if (!message) return '';
  return `${type}:${Number(event?.step || 0) || 0}:${message}`;
}

function canonicalAgenticEventList(events) {
  let rows = [];
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue;
    rows = mergeAgenticRunEventList(rows, event);
  }
  return rows;
}

function agenticTextDeltaEvent(event) {
  return ['reasoning_delta', 'text_delta', 'step_text_delta', 'section_delta']
    .includes(String(event?.type || event?.event || '').trim());
}

function agenticTextDeltaValue(event) {
  const type = String(event?.type || event?.event || '').trim();
  if (type === 'reasoning_delta') {
    return String(event?.reasoning || event?.reasoning_content || event?.text || event?.delta || '');
  }
  return String(event?.text || event?.delta || event?.content || '');
}

function mergeAgenticTextDeltaSnapshots(localEvent, remoteEvent) {
  const localText = agenticTextDeltaValue(localEvent);
  const remoteText = agenticTextDeltaValue(remoteEvent);
  const preferredText = remoteText.startsWith(localText)
    ? remoteText
    : localText.startsWith(remoteText)
      ? localText
      : remoteText.length > localText.length ? remoteText : localText;
  const merged = { ...localEvent, ...remoteEvent };
  if (String(merged.type || merged.event || '').trim() === 'reasoning_delta') {
    merged.reasoning = preferredText;
    delete merged.reasoning_content;
    delete merged.text;
    delete merged.delta;
  } else {
    merged.text = preferredText;
    delete merged.delta;
  }
  return merged;
}

function mergeAgenticEventListsPreservingLocal(localEvents, remoteEvents) {
  let rows = canonicalAgenticEventList(localEvents);
  const seen = new Set(rows.map(agenticEventFingerprint));
  const incoming = canonicalAgenticEventList(remoteEvents);
  for (const event of incoming) {
    const key = agenticEventFingerprint(event);
    if (seen.has(key)) continue;
    const terminalErrorKey = agenticTerminalErrorMergeKey(event);
    if (terminalErrorKey) {
      const localIndex = rows.findIndex((row) => agenticTerminalErrorMergeKey(row) === terminalErrorKey);
      if (localIndex >= 0) {
        const localOutput = rows[localIndex]?.output && typeof rows[localIndex].output === 'object' ? rows[localIndex].output : {};
        const remoteOutput = event?.output && typeof event.output === 'object' ? event.output : {};
        rows[localIndex] = {
          ...rows[localIndex],
          ...event,
          output: { ...localOutput, ...remoteOutput }
        };
        seen.add(agenticEventFingerprint(rows[localIndex]));
        continue;
      }
    }
    if (agenticTextDeltaEvent(event)) {
      const deltaKey = agenticDeltaMergeKey(event);
      const localIndex = rows.findIndex((row) => (
        agenticTextDeltaEvent(row) && agenticDeltaMergeKey(row) === deltaKey
      ));
      if (localIndex >= 0) {
        rows[localIndex] = mergeAgenticTextDeltaSnapshots(rows[localIndex], event);
        seen.add(agenticEventFingerprint(rows[localIndex]));
        continue;
      }
    }
    rows = mergeAgenticRunEventList(rows, event);
    seen.add(key);
  }
  return rows;
}

function longerAgenticText(primary, fallback) {
  const first = typeof primary === 'string' ? primary : String(primary || '');
  const second = typeof fallback === 'string' ? fallback : String(fallback || '');
  return first.length >= second.length ? first : second;
}

function agenticTextLooksTruncated(text) {
  return /\[\.\.\.agentic history truncated:/i.test(String(text || ''));
}

function preferredAgenticFinalText(remoteValue, localValue) {
  const remoteText = typeof remoteValue === 'string' ? remoteValue : String(remoteValue || '');
  const localText = typeof localValue === 'string' ? localValue : String(localValue || '');
  if (!remoteText.trim()) return localText;
  if (agenticTextLooksTruncated(remoteText) && localText.length > remoteText.length) return localText;
  return remoteText;
}

function agenticRunEventList(run) {
  if (!run || typeof run !== 'object') return [];
  if (Array.isArray(run.agenticEvents)) return run.agenticEvents;
  if (Array.isArray(run.events)) return run.events;
  if (Array.isArray(run.agentic_events)) return run.agentic_events;
  if (Array.isArray(run.agentic_trace?.events)) return run.agentic_trace.events;
  return [];
}

function mergeAgenticRunPreservingLocal(refreshed, local) {
  if (!local || typeof local !== 'object') return refreshed;
  const remote = refreshed && typeof refreshed === 'object' ? refreshed : {};
  const localEvents = agenticRunEventList(local);
  const remoteEvents = agenticRunEventList(remote);
  const liveOutput = String(local.liveOutput || local.live_output || '').trim();
  const liveThinking = String(local.liveThinking || local.live_thinking || local.thinking || local.reasoning || '').trim();
  const remoteLiveOutput = String(remote.liveOutput || remote.live_output || '').trim();
  const remoteLiveThinking = String(remote.liveThinking || remote.live_thinking || remote.thinking || remote.reasoning || '').trim();
  const remoteFinalText = String(remote.finalText || remote.final_text || remote.answer || remote.result || '').trim();
  const localFinalText = String(local.finalText || local.final_text || '').trim();
  const merged = {
    ...local,
    ...remote
  };
  if (!agenticRunThreadId(merged) && agenticRunThreadId(local)) {
    merged.threadId = agenticRunThreadId(local);
    merged.thread_id = agenticRunThreadId(local);
  }
  if (!String(merged.workspaceId || merged.workspace_id || '').trim() && String(local.workspaceId || local.workspace_id || '').trim()) {
    merged.workspaceId = local.workspaceId || local.workspace_id;
    merged.workspace_id = local.workspace_id || local.workspaceId;
  }
  const mergedEvents = mergeAgenticEventListsPreservingLocal(localEvents, remoteEvents);
  if (mergedEvents.length) {
    merged.agenticEvents = mergedEvents;
    delete merged.events;
    delete merged.agentic_events;
  }
  if (liveOutput || remoteLiveOutput) {
    merged.liveOutput = longerAgenticText(remote.liveOutput || remote.live_output || '', local.liveOutput || local.live_output || '');
    merged.live_output = merged.liveOutput;
  }
  if (liveThinking || remoteLiveThinking) {
    merged.liveThinking = longerAgenticText(
      remote.liveThinking || remote.live_thinking || remote.thinking || remote.reasoning || '',
      local.liveThinking || local.live_thinking || local.thinking || local.reasoning || ''
    );
    merged.live_thinking = merged.liveThinking;
  }
  if (remoteFinalText || localFinalText) {
    merged.finalText = preferredAgenticFinalText(remote.finalText || remote.final_text || remote.answer || remote.result || '', local.finalText || local.final_text || '');
    merged.final_text = merged.finalText;
  }
  const remoteErrorDetails = remote.errorDetails || remote.error_details || null;
  const localErrorDetails = local.errorDetails || local.error_details || null;
  if (!remoteErrorDetails && localErrorDetails) {
    merged.errorDetails = localErrorDetails;
    merged.error_details = localErrorDetails;
  }
  return merged;
}

function agenticTranscriptSegmentId(runId, step, kind, key) {
  const safeRunId = String(runId || 'run').trim() || 'run';
  const safeStep = Number(step || 0) || 0;
  const safeKind = String(kind || 'segment').trim() || 'segment';
  const safeKey = String(key || '').trim() || '0';
  return `${safeRunId}:${safeStep}:${safeKind}:${safeKey}`;
}

function agenticSegmentAppendText(segment, chunk) {
  const text = String(chunk || '');
  if (!segment || !text) return segment;
  const previous = String(segment.text || '');
  segment.text = (String(segment.kind || '') === 'reasoning'
    ? appendAgenticReasoningChunk(previous, text)
    : `${previous}${text}`);
  return segment;
}

function agenticAppendSegmentText(segments, runId, step, kind, key, chunk, extra = {}) {
  const id = agenticTranscriptSegmentId(runId, step, kind, key);
  let segment = segments.find((row) => row.id === id);
  if (!segment) {
    segment = {
      id,
      kind,
      step: Number(step || 0) || 0,
      text: '',
      ...extra
    };
    segments.push(segment);
  } else {
    Object.assign(segment, extra);
  }
  return agenticSegmentAppendText(segment, chunk);
}

function agenticMergeSegmentObject(previous, next) {
  if (previous && typeof previous === 'object' && next && typeof next === 'object' && !Array.isArray(previous) && !Array.isArray(next)) {
    return {
      ...previous,
      ...next,
      argumentsPreview: `${String(previous.argumentsPreview || '')}${String(next.argumentsDelta || next.argumentsPreview || '')}`.slice(-1200)
    };
  }
  return next == null ? previous : next;
}

function agenticUpsertSegment(segments, segment) {
  const id = String(segment?.id || '').trim();
  if (!id) {
    segments.push(segment);
    return segment;
  }
  const existing = segments.find((row) => String(row?.id || '') === id);
  if (!existing) {
    segments.push(segment);
    return segment;
  }
  const input = agenticMergeSegmentObject(existing.input, segment.input);
  const output = agenticMergeSegmentObject(existing.output, segment.output);
  Object.assign(existing, {
    ...segment,
    input,
    output,
    text: segment.text || existing.text
  });
  return existing;
}

function agenticSegmentTextFromEvent(event) {
  const text = String(event?.text || event?.delta || event?.message || '').trim();
  if (text) return text;
  const output = event?.output && typeof event.output === 'object' ? event.output : {};
  return String(output.message || output.error || output.reason || '').trim();
}

function agenticFinalTextAlreadyRendered(segments, finalText) {
  const text = String(finalText || '').trim();
  if (!text) return true;
  const normalizedText = text.replace(/\s+/g, ' ');
  return (Array.isArray(segments) ? segments : []).some((segment) => {
    const kind = String(segment?.kind || '');
    if (kind !== 'assistant_text' && kind !== 'error') return false;
    const rendered = String(segment?.text || '').trim();
    const normalizedRendered = rendered.replace(/\s+/g, ' ');
    return rendered === text ||
      normalizedRendered === normalizedText ||
      (text.length >= 24 && normalizedRendered.endsWith(normalizedText)) ||
      (text.length > 80 && normalizedRendered.includes(normalizedText));
  });
}

const AGENTIC_SUPERSEDED_TEXT_RECOVERY_REASONS = new Set([
  'empty_response',
  'intermediate_ack',
  'invalid_tool',
  'invalid_json',
  'artifact_incomplete',
  'action_not_executed',
  'insufficient_work_coverage'
]);

function agenticSupersededTextSteps(events) {
  const steps = new Set();
  for (const event of Array.isArray(events) ? events : []) {
    const type = String(event?.type || event?.event || '').trim();
    if (type !== 'recovery' && type !== 'recovery_limit') continue;
    const output = event?.output && typeof event.output === 'object' ? event.output : {};
    const reason = String(output.reason || event?.reason || '').trim();
    const step = Number(event?.step || 0) || 0;
    if (step > 0 && AGENTIC_SUPERSEDED_TEXT_RECOVERY_REASONS.has(reason)) {
      steps.add(step);
    }
  }
  return steps;
}

function agenticErrorDetailText(row: any = {}) {
  const output = row?.output && typeof row.output === 'object' ? row.output : {};
  const message = String(row.message || row.error || output.error || output.message || output.reason || '').trim();
  const status = agenticErrorStatus(row);
  const type = String(row.type || row.event || '').trim();
  const code = String(row.code || output.code || '').trim();
  const timeoutMs = Number(row.timeoutMs || output.timeoutMs || 0);
  const stack = String(row.stack || output.stack || '').trim();
  const details = { ...output };
  delete details.ok;
  delete details.status;
  delete details.error;
  delete details.message;
  delete details.reason;
  delete details.code;
  delete details.timeoutMs;
  delete details.stack;
  const detailText = Object.keys(details).length ? agenticSegmentDataText(details) : '';
  return [
    status ? `status: ${status}` : '',
    type ? `type: ${type}` : '',
    code ? `code: ${code}` : '',
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? `timeoutMs: ${timeoutMs}` : '',
    message ? `error: ${message}` : '',
    stack ? `stack:\n${stack}` : '',
    detailText ? `details:\n${detailText}` : ''
  ].filter(Boolean).join('\n').trim();
}

function agenticErrorStatus(row: any = {}) {
  const output = row?.output && typeof row.output === 'object' ? row.output : {};
  if (row?.retrying === true || output.retrying === true) return 'retrying';
  return String(row?.status || output.status || 'failed').trim() || 'failed';
}

function agenticStreamErrorEvent(event: any = {}) {
  const message = String(event.error || event.message || 'stream_error').trim() || 'stream_error';
  const details = event.errorDetails && typeof event.errorDetails === 'object'
    ? event.errorDetails
    : event.error_details && typeof event.error_details === 'object'
      ? event.error_details
      : {};
  const output = {
    ok: false,
    status: 'failed',
    error: message,
    ...details
  };
  output.ok = false;
  output.status = 'failed';
  output.error = message;
  return {
    type: 'stream_error',
    message,
    output
  };
}

function agenticRunErrorLogRows(run) {
  const rows = Array.isArray(run?.errorLog) ? run.errorLog
    : Array.isArray(run?.error_log) ? run.error_log
      : [];
  return rows.filter((row) => row && typeof row === 'object').slice(-20);
}

function agenticRunTranscriptSegments(run, options: any = {}) {
  const runId = agenticRunIdValue(run, 'pending');
  const events = agenticRunEventList(run);
  const supersededTextSteps = agenticSupersededTextSteps(events);
  const segments = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    const step = Number(event.step || 0) || 0;
    const tool = String(event.tool || '').trim();
    const callId = String(event.callId || event.call_id || '').trim();
    if (type === 'step_start') {
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'step_header', index),
        kind: 'step_header',
        step,
        text: agenticSegmentTextFromEvent(event) || `Step ${step || ''} - LLM이 다음 행동을 결정 중입니다`
      });
      continue;
    }
    if (type === 'reasoning_delta' || event.reasoning) {
      const reasoningText = String(event.reasoning || event.reasoning_content || event.text || event.delta || '');
      agenticAppendSegmentText(segments, runId, step, 'reasoning', step || index, reasoningText, {
        streaming: options.active === true
      });
      continue;
    }
    if (type === 'text_delta' || type === 'step_text_delta' || type === 'section_delta') {
      if ((type === 'text_delta' || type === 'step_text_delta') && supersededTextSteps.has(step)) {
        continue;
      }
      agenticAppendSegmentText(segments, runId, step, 'assistant_text', step || index, String(event.text || event.delta || ''), {
        streaming: options.active === true
      });
      continue;
    }
    if (type === 'final_text') {
      const finalText = String(event.text || event.finalText || event.final_text || event.output?.text || event.output?.message || '').trim();
      if (finalText && !agenticFinalTextAlreadyRendered(segments, finalText)) {
        segments.push({
          id: agenticTranscriptSegmentId(runId, step, 'assistant_text', `final-${index}`),
          kind: 'assistant_text',
          step,
          status: 'completed',
          text: finalText
        });
      }
      continue;
    }
    if (type === 'section_start') {
      const heading = String(event.message || event.output?.heading || '').trim() || `Section ${step || ''}`;
      agenticAppendSegmentText(segments, runId, step, 'assistant_text', `section-${step || index}`, `## ${heading}\n\n`, {
        streaming: options.active === true
      });
      continue;
    }
    if (type === 'model_step') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'model_status', index),
        kind: 'model_status',
        step,
        output,
        status: 'completed',
        text: agenticModelStepSummary(output)
      });
      continue;
    }
    if (type === 'tool_start') {
      agenticUpsertSegment(segments, {
        id: agenticTranscriptSegmentId(runId, step, 'command', callId || index),
        kind: 'command',
        step,
        callId,
        tool,
        input: event.input,
        status: 'running',
        text: tool || 'tool'
      });
      continue;
    }
    if (type === 'tool_call_delta') {
      agenticUpsertSegment(segments, {
        id: agenticTranscriptSegmentId(runId, step, 'command', callId || `prepare-${index}`),
        kind: 'command',
        step,
        callId,
        tool,
        input: event.input,
        status: 'running',
        text: tool || 'tool'
      });
      continue;
    }
    if (type === 'tool_delta') {
      const output = event.output && typeof event.output === 'object' ? event.output : {};
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'tool_stream', `${callId || index}:${output.stream || ''}`),
        kind: 'tool_stream',
        step,
        callId,
        tool,
        output,
        status: 'streaming',
        text: String(output.text || event.text || '')
      });
      continue;
    }
    if (type === 'tool_result') {
      const output = event.output == null ? {} : event.output;
      const outputObject = output && typeof output === 'object' ? output : {};
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, agenticEventRequiresApproval(event) ? 'approval' : 'tool_result', callId || index),
        kind: agenticEventRequiresApproval(event) ? 'approval' : 'tool_result',
        step,
        callId,
        tool,
        output,
        status: outputObject.ok === false ? 'failed' : 'completed',
        text: tool || 'tool'
      });
      continue;
    }
    if (type === 'recovery' || type === 'recovery_limit') {
      const retrying = event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying';
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'recovery', index),
        kind: 'recovery',
        step,
        output: event.output,
        status: type === 'recovery_limit' && !retrying ? 'failed' : 'running',
        text: agenticEventOutputText(event).trim() || agenticSegmentTextFromEvent(event)
      });
      continue;
    }
    if (agenticEventErrorMessage(event)) {
      const retrying = event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying';
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'error', index),
        kind: 'error',
        step,
        status: retrying ? 'retrying' : 'failed',
        text: agenticErrorDetailText({
          ...event,
          status: retrying ? 'retrying' : 'failed',
          message: agenticEventErrorMessage(event)
        }) || agenticEventErrorMessage(event)
      });
      continue;
    }
    if (type === 'context_compression') {
      const phase = String(event?.output?.phase || 'completed').trim();
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'context_compression', index),
        kind: 'context_compression',
        step,
        output: event.output,
        status: phase === 'failed' ? 'failed' : phase === 'started' ? 'running' : 'completed',
        text: agenticEventOutputText(event).trim() || agenticEventLabel(event)
      });
      continue;
    }
    if (type === 'tool_batch_start' || type === 'plan_start' || type === 'plan_ready') {
      segments.push({
        id: agenticTranscriptSegmentId(runId, step, 'assistant_text', `${type}-${index}`),
        kind: 'assistant_text',
        step,
        text: agenticEventOutputText(event).trim() || agenticEventLabel(event)
      });
    }
  }
  const existingErrorText = new Set(segments
    .filter((segment) => String(segment?.kind || '') === 'error')
    .map((segment) => String(segment?.text || '').trim())
    .filter(Boolean));
  for (const [index, row] of agenticRunErrorLogRows(run).entries()) {
    const text = agenticErrorDetailText(row);
    if (!text || existingErrorText.has(text)) continue;
    existingErrorText.add(text);
    segments.push({
      id: agenticTranscriptSegmentId(runId, Number(row.step || 0) || 0, 'error_log', index),
      kind: 'error',
      step: Number(row.step || 0) || 0,
      status: agenticErrorStatus(row),
      text
    });
  }
  const finalText = String(run?.finalText || run?.final_text || run?.answer || run?.result || '').trim();
  if (finalText) {
    if (!agenticFinalTextAlreadyRendered(segments, finalText)) {
      const status = String(run?.status || '').trim().toLowerCase();
      const finalStep = status === 'failed'
        ? 0
        : segments.reduce((max, segment) => Math.max(max, Number(segment?.step || 0) || 0), 0);
      segments.push({
        id: agenticTranscriptSegmentId(runId, finalStep, status === 'failed' ? 'error' : 'assistant_text', 'final'),
        kind: status === 'failed' ? 'error' : 'assistant_text',
        step: finalStep,
        status: status === 'failed' ? 'failed' : 'completed',
        text: finalText
      });
    }
  }
  const runError = String(run?.error || '').trim();
  const errorAlreadyRendered = runError && segments.some((segment) => (
    String(segment?.kind || '') === 'error' && String(segment?.text || '').includes(runError)
  ));
  if (runError && !errorAlreadyRendered) {
    const errorDetails = run?.errorDetails && typeof run.errorDetails === 'object'
      ? run.errorDetails
      : run?.error_details && typeof run.error_details === 'object'
        ? run.error_details
        : {};
    segments.push({
      id: agenticTranscriptSegmentId(runId, 0, 'error', 'run-error'),
      kind: 'error',
      step: 0,
      status: 'failed',
      text: agenticErrorDetailText({
        type: 'run_error',
        message: runError,
        output: errorDetails
      }) || runError
    });
  }
  if (!segments.length) {
    const fallback = String(run?.liveOutput || run?.finalText || run?.answer || run?.result || run?.error || '').trim();
    if (fallback) {
      segments.push({
        id: agenticTranscriptSegmentId(runId, 0, 'assistant_text', 'fallback'),
        kind: 'assistant_text',
        step: 0,
        text: fallback
      });
    }
  }
  return segments;
}

function agenticLatestReasoningSegment(run) {
  const segments = agenticRunTranscriptSegments(run, { active: true });
  return [...segments].reverse().find((segment) => String(segment.kind || '') === 'reasoning') || null;
}

function agenticSegmentDataText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value || '');
  }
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

function agenticInlineSummary(value, maxChars = 180) {
  const limit = Math.max(20, Number(maxChars || 180));
  const raw = String(value == null ? '' : value);
  const sampled = raw.length > limit * 6
    ? `${raw.slice(0, limit * 4)} ${raw.slice(-Math.max(20, limit))}`
    : raw;
  const text = sampled.replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function agenticFirstPresent(obj, keys) {
  const source = obj && typeof obj === 'object' ? obj : {};
  for (const key of keys) {
    const value = source[key];
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

function agenticModelStepSummary(output) {
  const data = output && typeof output === 'object' ? output : {};
  const strategy = agenticFirstPresent(data, ['tool_call_strategy', 'toolCallStrategy', 'strategy']);
  const replay = agenticFirstPresent(data, ['replay_mode', 'replayMode']);
  const finish = agenticFirstPresent(data, ['finish_reason', 'finishReason']);
  const toolCalls = Number(data.tool_calls ?? data.toolCalls ?? 0);
  const streamedText = Number(data.streamed_text_chars ?? data.streamedTextChars ?? 0);
  const streamedReasoning = Number(data.streamed_reasoning_chars ?? data.streamedReasoningChars ?? 0);
  const warnings = Array.isArray(data.warnings) ? data.warnings.length : 0;
  const parts = [
    strategy ? `strategy: ${strategy}` : '',
    replay ? `mode: ${replay}` : '',
    finish ? `finish: ${finish}` : '',
    toolCalls ? `${toolCalls} tool call${toolCalls === 1 ? '' : 's'}` : 'no tool calls',
    streamedText ? `${formatNumber(streamedText)} text chars streamed` : '',
    streamedReasoning ? `${formatNumber(streamedReasoning)} reasoning chars streamed` : '',
    warnings ? `${warnings} warning${warnings === 1 ? '' : 's'}` : ''
  ].filter(Boolean);
  return parts.length ? agenticInlineSummary(parts.join(' | '), 240) : 'LLM step completed';
}

function agenticTodoSummaryFromRows(rows) {
  const todos = Array.isArray(rows) ? rows : [];
  if (!todos.length) return '';
  const counts = todos.reduce((acc, todo) => {
    const status = String(todo?.status || 'pending').trim() || 'pending';
    acc[status] = Number(acc[status] || 0) + 1;
    return acc;
  }, {});
  const active = todos.find((todo) => String(todo?.status || '') === 'in_progress') || todos.find((todo) => String(todo?.status || '') === 'pending') || todos[0];
  const parts = [
    counts.in_progress ? `${counts.in_progress} in progress` : '',
    counts.pending ? `${counts.pending} pending` : '',
    counts.completed ? `${counts.completed} done` : '',
    todos.some((todo) => String(todo?.status || '') === 'completed' && !agenticTodoEvidenceText(todo)) ? 'evidence missing' : ''
  ].filter(Boolean);
  const activeText = agenticInlineSummary(active?.content || '', 120);
  return `${parts.join(', ') || `${todos.length} item${todos.length === 1 ? '' : 's'}`}${activeText ? ` - ${activeText}` : ''}`;
}

function agenticTodosFromOutput(output) {
  const data = output && typeof output === 'object' ? output : {};
  const todos = Array.isArray(data.todos)
    ? data.todos
    : Array.isArray(data.result?.todos)
      ? data.result.todos
      : data.todo
        ? [data.todo]
        : [];
  return todos.filter((todo) => todo && typeof todo === 'object');
}

function agenticTodoEvidenceText(todo) {
  return String(todo?.evidence || todo?.completionEvidence || todo?.completion_evidence || '').trim();
}

function agenticTodoStatusTone(todo) {
  const status = String(todo?.status || 'pending').trim();
  if (status === 'completed') return agenticTodoEvidenceText(todo) ? 'good' : 'warning';
  if (status === 'in_progress') return 'warning';
  if (status === 'cancelled') return 'danger';
  return '';
}

function agenticTodoStatusLabel(todo) {
  const status = String(todo?.status || 'pending').trim();
  if (status === 'completed') return '완료';
  if (status === 'in_progress') return '진행 중';
  if (status === 'cancelled') return '취소';
  return '대기';
}

function agenticToolInputSummary(tool, input) {
  const name = String(tool || '').trim();
  const data = input && typeof input === 'object' ? input : {};
  if (name === 'todo') {
    const action = String(data.action || '').trim() || 'update';
    const rows = Array.isArray(data.items) ? data.items : [];
    const itemText = data.content || rows.map((item) => item?.content).filter(Boolean).join('; ');
    return agenticInlineSummary(`todo ${action}${itemText ? `: ${itemText}` : ''}`, 180);
  }
  if (name === 'terminal' || name === 'process' || name === 'execute_code') {
    const command = agenticFirstPresent(data, ['command', 'cmd', 'code', 'script']);
    return command ? agenticInlineSummary(command, 180) : '';
  }
  if (name.includes('search')) {
    const query = agenticFirstPresent(data, ['query', 'pattern', 'q']);
    const path = agenticFirstPresent(data, ['path', 'root', 'cwd']);
    return agenticInlineSummary([query ? `query: ${query}` : '', path ? `path: ${path}` : ''].filter(Boolean).join(' | '), 180);
  }
  const pathValue = agenticFirstPresent(data, ['path', 'file', 'targetPath', 'target_path', 'relativePath', 'relative_path']);
  if (pathValue) return agenticInlineSummary(pathValue, 180);
  const keys = Object.keys(data).filter((key) => data[key] != null).slice(0, 3);
  return keys.length ? agenticInlineSummary(keys.map((key) => `${key}: ${agenticInlineSummary(data[key], 60)}`).join(' | '), 180) : '';
}

function agenticToolResultSummary(tool, output) {
  const name = String(tool || '').trim();
  const data = output && typeof output === 'object' ? output : {};
  if (data.ok === false) return agenticInlineSummary(data.error || data.message || 'failed', 180);
  if (name === 'todo') {
    return agenticTodoSummaryFromRows(data.todos || (data.todo ? [data.todo] : []));
  }
  if (Array.isArray(data.results)) {
    const truncated = data.truncated ? ' truncated' : '';
    return `${formatNumber(data.results.length)} result${data.results.length === 1 ? '' : 's'}${truncated}`;
  }
  if (Array.isArray(data.files)) {
    return `${formatNumber(data.files.length)} file${data.files.length === 1 ? '' : 's'}`;
  }
  if (typeof data.content === 'string') {
    const pathValue = agenticFirstPresent(data, ['path', 'relativePath', 'relative_path']);
    return agenticInlineSummary(`${pathValue ? `${pathValue} - ` : ''}${formatBytesCompact(data.content.length)} text`, 180);
  }
  const exitCode = data.exitCode ?? data.exit_code ?? data.code;
  const command = agenticFirstPresent(data, ['command', 'cmd']);
  const stdout = agenticFirstPresent(data, ['stdout', 'output']);
  const stderr = agenticFirstPresent(data, ['stderr', 'error']);
  if (exitCode != null || stdout || stderr) {
    return agenticInlineSummary([
      command ? `cmd: ${command}` : '',
      exitCode != null ? `exit ${exitCode}` : '',
      stdout ? `stdout: ${stdout}` : '',
      stderr ? `stderr: ${stderr}` : ''
    ].filter(Boolean).join(' | '), 180);
  }
  const message = agenticFirstPresent(data, ['message', 'summary', 'status', 'path']);
  if (message) return agenticInlineSummary(message, 180);
  return data.ok === true ? 'completed' : '';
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

function agenticEventNeedsTranscriptRender(type) {
  return [
    'step_start',
    'section_start',
    'reasoning_delta',
    'step_finish',
    'model_step',
    'tool_start',
    'tool_call_delta',
    'tool_delta',
    'tool_result',
    'todo_snapshot',
    'tool_batch_start',
    'context_compression',
    'run_cancel',
    'run_cancel_error',
    'recovery',
    'recovery_limit',
    'recovery_partial_final',
    'stream_error',
    'runtime_error',
    'runtime_retry',
    'private_runtime_done'
  ].includes(String(type || '').trim());
}

function agenticEventCanPatchLiveTranscript(type) {
  return ['text_delta', 'step_text_delta', 'section_delta', 'reasoning_delta'].includes(String(type || '').trim());
}

function agenticEventLabel(event) {
  const error = agenticEventErrorMessage(event);
  if (error) return `Agentic 오류: ${error}`;
  const type = String(event?.type || event?.event || 'event');
  const tool = String(event?.tool || '').trim();
  const cleanLabels = {
    tool_batch_start: '도구 batch 실행',
    tool_call_delta: '도구 호출 준비',
    tool_delta: '도구 출력 수신',
    todo_snapshot: 'TODO 갱신',
    model_step: 'LLM 응답 수신',
    plan_start: '계획 작성 시작',
    plan_ready: '계획 준비 완료',
    approval_required: '승인 필요',
    approval_approving: '승인 처리 중',
    approval_rejecting: '거절 처리 중',
    approval_approved: '승인 완료',
    approval_rejected: '거절 완료',
    approval_error: '승인 오류',
    approval_continuation: '승인 후 재개 완료',
    approval_continuation_error: '승인 후 재개 오류',
    context_compression: 'context 압축',
    private_runtime_done: 'agent 실행 완료',
    recovery: '복구 재시도',
    recovery_limit: '복구 반복 중단',
    recovery_partial_final: '부분 결과 반환',
    run_start: '실행 시작',
    run_completed: '실행 완료',
    run_failed: '실행 실패',
    run_error: '실행 오류',
    run_cancel: '실행 취소',
    run_cancel_error: '실행 취소 오류',
    run_waiting_approval: '승인 대기',
    stream_error: 'stream 오류',
    workspace_selected: 'workspace 선택',
    workspace_opened: 'workspace 열기',
    workspace_open_error: 'workspace 열기 오류',
    workspace_error: 'workspace 오류',
    conversation_new: '새 대화'
  };
  if (type === 'tool_start') return `${tool || 'tool'} 실행`;
  if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
  if (type === 'section_start') return `Section 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'section_finish') return `Section 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'step_start') return `Step ${Number(event?.step || 0)} 시작`;
  if (type === 'step_finish') return `Step ${Number(event?.step || 0)} 완료`;
  if (cleanLabels[type]) return cleanLabels[type];
  if (type === 'tool_start') return `${tool || 'tool'} 실행`;
  if (type === 'tool_result') return `${tool || 'tool'} ${event?.output?.ok === false ? '실패' : '완료'}`;
  if (type === 'tool_batch_start') return '도구 batch 실행';
  if (type === 'plan_start') return '계획 수립 시작';
  if (type === 'plan_ready') return '계획 준비 완료';
  if (type === 'section_start') return `섹션 시작: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'section_finish') return `섹션 완료: ${String(event?.message || '').trim() || Number(event?.step || 0)}`;
  if (type === 'step_start') return `step ${Number(event?.step || 0)} 시작`;
  if (type === 'step_finish') return `step ${Number(event?.step || 0)} 완료`;
  const labels: Record<string, string> = {
    approval_required: '승인 필요',
    approval_approving: '승인 처리 중',
    approval_rejecting: '거절 처리 중',
    approval_approved: '승인 완료',
    approval_rejected: '거절 완료',
    approval_error: '승인 오류',
    approval_continuation: '승인 후 재개 완료',
    approval_continuation_error: '승인 후 재개 오류',
    context_compression: 'context 압축',
    private_runtime_done: 'agent 실행 완료',
    recovery: '복구 재시도',
    recovery_limit: '복구 반복 중단',
    recovery_partial_final: '부분 결과 반환',
    run_start: '실행 시작',
    run_completed: '실행 완료',
    run_failed: '실행 실패',
    run_error: '실행 오류',
    run_cancel: '실행 취소',
    run_cancel_error: '실행 취소 오류',
    run_waiting_approval: '승인 대기',
    stream_error: 'stream 오류',
    workspace_selected: 'workspace 선택',
    workspace_error: 'workspace 오류',
    conversation_new: '새 대화'
  };
  return labels[type] || type.replace(/_/g, ' ');
}

function agenticEventSummary(event) {
  if (!event || typeof event !== 'object') return '';
  const raw = event.message || event.tool || event.step || event.name || event.status || '';
  return clipConversationText(String(raw || '').replace(/\s+/g, ' ').trim(), 220);
}

function agenticEventRequiresApproval(event) {
  const output = event && typeof event.output === 'object' ? event.output : {};
  return String(event?.type || '') === 'tool_result' && output.approval_required === true;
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

function latestAgenticTodoOutput(run) {
  const events = agenticRunEventList(run);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    if (type !== 'todo_snapshot') continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    if (agenticTodosFromOutput(output).length) return output;
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    const tool = String(event.tool || event.name || '').trim();
    if (type !== 'tool_result' || tool !== 'todo') continue;
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    if (agenticTodosFromOutput(output).length) return output;
  }
  return null;
}

function agenticTerminalProgress(status) {
  const value = String(status || '').trim().toLowerCase();
  if (value === 'waiting_approval') {
    return { runLabel: '승인 대기', activityLabel: '승인 대기', tone: 'warning' };
  }
  if (['completed', 'succeeded', 'success'].includes(value)) {
    return { runLabel: '완료', activityLabel: '완료', tone: 'good' };
  }
  if (['failed', 'error'].includes(value)) {
    return { runLabel: '실패', activityLabel: '실패', tone: 'danger' };
  }
  if (['canceled', 'cancelled'].includes(value)) {
    return { runLabel: '취소', activityLabel: '취소', tone: 'warning' };
  }
  if (value === 'rejected') {
    return { runLabel: '거절', activityLabel: '거절', tone: 'warning' };
  }
  return null;
}

function agenticToolActivityFailed(event) {
  const output = event?.output && typeof event.output === 'object' ? event.output : {};
  const status = String(event?.status || output.status || '').trim().toLowerCase();
  const exitCode = output.exitCode ?? output.exit_code;
  return ['failed', 'error'].includes(status) ||
    event?.error != null ||
    output.ok === false ||
    output.success === false ||
    (exitCode != null && Number(exitCode) !== 0);
}

function agenticCurrentActivity(run) {
  const rawStatus = String(run?.status || '').trim().toLowerCase();
  const status = rawStatus || (state.agenticRunning && run ? 'running' : '');
  const terminal = agenticTerminalProgress(status);
  if (terminal) return { ...terminal, status, source: 'run_status' };

  const runLabel = ['running'].includes(status)
    ? '실행 중'
    : ['queued', 'pending'].includes(status)
      ? '대기'
      : run
        ? '상태 확인 중'
        : '없음';
  const base = {
    status: status || 'idle',
    runLabel,
    activityLabel: status === 'running' ? '실행 준비 중' : status ? '실행 대기' : '대기 중',
    tone: status === 'running' ? 'info' : 'subtle',
    source: 'run_status'
  };
  const events = agenticRunEventList(run);
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index] && typeof events[index] === 'object' ? events[index] : {};
    const type = String(event.type || event.event || '').trim();
    const step = Number(event.step || 0) || 0;
    const tool = String(event.tool || event.name || '').trim() || '도구';
    if (type === 'context_compression') {
      const output = event?.output && typeof event.output === 'object' ? event.output : {};
      const strategy = String(output.strategy || 'deterministic').trim();
      const phase = String(output.phase || 'completed').trim();
      const strategyLabel = strategy === 'llm'
        ? 'LLM 요약'
        : strategy === 'history_reset'
          ? '최소 이력 재구성'
          : '규칙 기반 압축';
      const phaseLabel = phase === 'started' ? '진행 중' : phase === 'failed' ? '실패' : '완료';
      return {
        ...base,
        activityLabel: `컨텍스트 복구 · ${strategyLabel} ${phaseLabel}`,
        tone: phase === 'failed' ? 'danger' : phase === 'completed' ? 'good' : 'warning',
        source: type
      };
    }
    if (type === 'runtime_retry' || event?.output?.retrying === true || String(event?.output?.status || '').trim() === 'retrying') {
      return { ...base, activityLabel: '오류 발생 · 재시도 중', tone: 'danger', source: type || 'runtime_retry' };
    }
    if (agenticEventErrorMessage(event)) {
      return { ...agenticTerminalProgress('failed'), status: 'failed', source: type || 'event' };
    }
    if (['run_waiting_approval', 'approval_required'].includes(type) || agenticEventRequiresApproval(event)) {
      return { ...agenticTerminalProgress('waiting_approval'), status: 'waiting_approval', source: type || 'tool_result' };
    }
    if (['run_completed', 'private_runtime_done'].includes(type)) {
      return { ...agenticTerminalProgress('completed'), status: 'completed', source: type };
    }
    if (['run_failed', 'run_error', 'runtime_error', 'stream_error'].includes(type)) {
      return { ...agenticTerminalProgress('failed'), status: 'failed', source: type };
    }
    if (type === 'run_cancel') {
      return { ...agenticTerminalProgress('canceled'), status: 'canceled', source: type };
    }
    if (type === 'step_start') {
      return { ...base, activityLabel: step ? `Step ${step} · 판단 중` : 'Step · 판단 중', source: type };
    }
    if (type === 'model_step') {
      return { ...base, activityLabel: '응답 분석/도구 결정', source: type };
    }
    if (type === 'tool_start' || type === 'tool_delta') {
      return { ...base, activityLabel: `${tool} 실행 중`, source: type };
    }
    if (type === 'tool_result') {
      const failed = agenticToolActivityFailed(event);
      return { ...base, activityLabel: `${tool} ${failed ? '실패' : '완료'}`, tone: failed ? 'danger' : 'good', source: type };
    }
    if (type === 'step_finish') {
      return { ...base, activityLabel: step ? `Step ${step} 완료` : 'Step 완료', tone: 'good', source: type };
    }
  }
  return base;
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

function agenticRunAnswerText(run) {
  if (!run) return '';
  const status = String(run.status || 'completed');
  const answer = String(run.finalText || run.answer || run.result || '').trim();
  const liveOutput = String(run.liveOutput || '').trim();
  const statusDetail = String(run.statusDetail || run.status_detail || '').trim();
  const errorLog = agenticRunErrorLogRows(run).map(agenticErrorDetailText).filter(Boolean).join('\n\n');
  const error = errorLog || statusDetail || String(run.error || '').trim();
  if (status === 'waiting_approval') {
    return liveOutput || answer || '승인이 필요합니다. 이 Agentic 작업을 계속하려면 왼쪽 승인 요청을 검토하세요.';
  }
  return answer || liveOutput || error || (status === 'running' ? 'Agent가 실행 중입니다. 중간 출력이 여기에 표시됩니다.' : '이 실행에서 반환된 LLM 답변이 없습니다.');
}

function agenticRunThinkingText(run) {
  return String(run?.liveThinking || run?.thinking || run?.reasoning || run?.reasoning_content || '').trim();
}

function agenticRecoveryReasonMessage(reason, output: any = {}) {
  const value = String(reason || '').trim();
  if (output.partialFinal === true) return '복구 한도에 도달해 수집된 증거를 부분 결과로 정리합니다.';
  const labels = {
    empty_response: '모델이 최종 답변/도구 호출 없이 멈춰 복구합니다.',
    truncation: '응답 길이 초과로 끊긴 부분부터 이어갑니다.',
    intermediate_ack: '중간 확인 답변이라 실제 작업을 계속합니다.',
    invalid_tool: '지원하지 않는 도구 호출을 고쳐 다시 시도합니다.',
    invalid_json: '잘못된 tool JSON을 고쳐 다시 시도합니다.',
    insufficient_work_coverage: '근거/작업 커버리지가 부족해 계속 진행합니다.',
    artifact_incomplete: '요청 산출물 검증이 끝나지 않아 계속 진행합니다.'
  };
  return labels[value] || '복구 지시를 추가해 다시 시도합니다.';
}

function agenticRecoveryOutputLine(event) {
  const output = event?.output && typeof event.output === 'object' ? event.output : {};
  const reason = String(output.reason || '').trim() || 'unknown';
  const count = Number(output.count || 0);
  const max = Number(output.max || 0);
  const countLabel = count > 0 && max > 0 ? ` ${count}/${max}` : '';
  return `[복구: ${reason}${countLabel}] ${agenticRecoveryReasonMessage(reason, output)}`;
}

function agenticEventOutputText(event) {
  if (!event || typeof event !== 'object') return '';
  const error = agenticEventErrorMessage(event);
  if (error) return `\n\n[Agentic 오류] ${error}\n\n`;
  const type = String(event.type || '').trim();
  const tool = String(event.tool || '').trim();
  if (type === 'tool_call_delta') return '';
  if (type === 'tool_delta') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    const streamName = String(output.stream || '').trim();
    const text = String(output.text || event.text || '').trim();
    return text ? `[${tool || 'tool'}${streamName ? ` ${streamName}` : ''}] ${text}` : '';
  }
  if (type === 'tool_start') return `[${tool || 'tool'}] 실행 중`;
  if (type === 'tool_batch_start') {
    const count = Number(event.output?.count || 0);
    return `[tools] ${count > 0 ? `${count}개` : '여러'} 도구 실행 중`;
  }
  if (type === 'tool_result') {
    if (agenticEventRequiresApproval(event)) return '';
    return `[${tool || 'tool'}] ${event.output?.ok === false ? '실패' : '완료'}`;
  }
  if (type === 'recovery') {
    return agenticRecoveryOutputLine(event);
  }
  if (type === 'recovery_partial_final') {
    return '[복구] 수집된 증거를 바탕으로 부분 결과를 반환합니다.';
  }
  if (type === 'context_compression') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    const strategy = String(output.strategy || 'deterministic').trim();
    const phase = String(output.phase || 'completed').trim();
    const strategyLabel = strategy === 'llm'
      ? 'LLM 요약'
      : strategy === 'history_reset'
        ? '최소 이력 재구성'
        : '규칙 기반 압축';
    const phaseLabel = phase === 'started' ? '시작' : phase === 'failed' ? '실패' : '완료';
    const requestAttempt = Number(output.requestAttempt || 0);
    const beforeMessages = Number(output.beforeMessageCount || output.sourceMessageCount || 0);
    const afterMessages = Number(output.afterMessageCount || output.retainedTailCount || 0);
    const beforeTokens = Number(output.beforeEstimatedTokens || 0);
    const afterTokens = Number(output.afterEstimatedTokens || 0);
    const metrics = [
      requestAttempt ? `요청 ${formatNumber(requestAttempt)}회차` : '',
      beforeMessages || afterMessages ? `메시지 ${formatNumber(beforeMessages)} → ${formatNumber(afterMessages)}` : '',
      beforeTokens || afterTokens ? `예상 토큰 ${formatNumber(beforeTokens)} → ${formatNumber(afterTokens)}` : ''
    ].filter(Boolean).join(' · ');
    return `컨텍스트 복구 · ${strategyLabel} ${phaseLabel}${metrics ? ` (${metrics})` : ''}`;
  }
  if (type === 'step_start') return `[step ${Number(event.step || 0) || ''}] 다음 행동을 결정합니다.`;
  if (type === 'step_finish') return `[step ${Number(event.step || 0) || ''}] 완료`;
  if (type === 'plan_start') return '[계획] 작성 중';
  if (type === 'plan_ready') return '[계획] 준비 완료';
  if (type === 'private_runtime_done') return '[agent] 실행 완료';
  if (type === 'tool_call_delta') return '';
  if (type === 'tool_delta') {
    const output = event.output && typeof event.output === 'object' ? event.output : {};
    const streamName = String(output.stream || '').trim();
    const text = String(output.text || event.text || '');
    return text ? `\n\n[${tool || 'tool'}${streamName ? ` ${streamName}` : ''}]\n${text}\n\n` : '';
  }
  if (type === 'tool_start') return `\n\n[${tool || 'tool'}] 실행 중...\n\n`;
  if (type === 'tool_batch_start') {
    const count = Number(event.output?.count || 0);
    return `\n\n[tools] ${count > 0 ? `${count}개` : '여러'} 도구 실행 중...\n\n`;
  }
  if (type === 'tool_result') {
    if (agenticEventRequiresApproval(event)) return '';
    return `\n\n[${tool || 'tool'}] ${event.output?.ok === false ? '실패' : '완료'}\n\n`;
  }
  if (type === 'text_delta' || type === 'step_text_delta') return String(event.text || '');
  if (type === 'recovery') {
    return `\n\n${agenticRecoveryOutputLine(event)}\n\n`;
  }
  if (type === 'recovery_partial_final') {
    return '\n\n[복구] 수집된 증거를 바탕으로 부분 결과를 반환합니다.\n\n';
  }
  if (type === 'step_start') return `\n\n[step ${Number(event.step || 0) || ''}] LLM 판단: 다음 행동을 결정합니다. 도구 호출 또는 최종 답변을 선택하는 단계입니다.\n\n`;
  if (type === 'step_finish') return `\n\n[step ${Number(event.step || 0) || ''}] 완료\n\n`;
  if (type === 'plan_start') return `\n\n[계획] 계획을 작성 중입니다...\n\n`;
  if (type === 'plan_ready') return `\n\n[계획] 계획이 준비되었습니다\n\n`;
  if (type === 'private_runtime_done') return `\n\n[agent] 실행이 완료되었습니다\n\n`;
  return '';
}

function isAgenticRunLive(run) {
  const status = String(run?.status || '').trim().toLowerCase();
  return status === 'running' || status === 'waiting_approval';
}

function agenticInputBlocked(run = activeAgenticRun()) {
  const status = String(run?.status || '').trim().toLowerCase();
  return state.agenticRunning === true ||
    state.agenticCanceling === true ||
    Boolean(state.agenticStreamRequestId) ||
    status === 'running' ||
    status === 'queued' ||
    status === 'pending' ||
    status === 'waiting_approval';
}

function shouldRenderAgenticManualMessages(run) {
  const status = String(run?.status || '').trim().toLowerCase();
  return status === 'running' || status === 'waiting_approval' || agenticRunEventList(run).length > 0;
}

function agenticConversationRuns() {
  const runs = Array.isArray(state.agenticRuns) ? state.agenticRuns : [];
  const currentThreadId = String(state.agenticThreadId || '').trim();
  const currentThreadRuns = currentThreadId
    ? runs.filter((run) => agenticRunThreadId(run) === currentThreadId).reverse()
    : [];
  const selectedId = String(state.agenticSelectedRunId || '').trim();
  if (selectedId) {
    const selected = runs.find((run) => agenticRunIdValue(run) === selectedId);
    if (selected && currentThreadId && agenticRunThreadId(selected) === currentThreadId) {
      return currentThreadRuns.length ? currentThreadRuns : [selected];
    }
    return selected ? [selected] : [];
  }
  const activeRunId = String(state.agenticRunId || '').trim();
  if (state.agenticRunning && activeRunId) {
    const active = runs.find((run) => agenticRunIdValue(run) === activeRunId);
    if (active && currentThreadId && agenticRunThreadId(active) === currentThreadId) {
      return currentThreadRuns.length ? currentThreadRuns : [active];
    }
    if (active) return [active];
  }
  return currentThreadRuns;
}

function agenticRunMessages(run) {
  if (!run) return [];
  const runId = agenticRunIdValue(run, 'pending');
  const status = String(run.status || 'completed');
  const prompt = agenticRunDisplayPrompt(run);
  const content = agenticRunAnswerText(run);
  const messages = [];
  if (prompt) {
    messages.push({
      id: `${runId}-prompt`,
      role: 'user',
      content: prompt,
      created_at: run.startedAt || run.createdAt
    });
  }
  messages.push({
    id: `${runId}-answer`,
    role: 'assistant',
    content,
    created_at: run.completedAt || run.updatedAt || run.startedAt || run.createdAt,
    streaming: status === 'running'
  });
  return messages;
}

function agenticConversationMessages() {
  return agenticConversationRuns().flatMap(agenticRunMessages);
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

const AGENTIC_STEP_ACTIVITY_KINDS = ['model_status', 'command', 'tool_stream', 'tool_result'];

function agenticSegmentKind(segment) {
  return String(segment?.kind || '').trim();
}

function agenticIsStepActivitySegment(segment) {
  return AGENTIC_STEP_ACTIVITY_KINDS.includes(agenticSegmentKind(segment));
}

function agenticErrorGroupKey(segment) {
  const step = Number(segment?.step || 0) || 0;
  return step > 0 ? `step:${step}` : 'run';
}

function agenticErrorGroups(segments) {
  const groups = new Map();
  for (const segment of Array.isArray(segments) ? segments : []) {
    if (agenticSegmentKind(segment) !== 'error') continue;
    const key = agenticErrorGroupKey(segment);
    const group = groups.get(key) || [];
    group.push(segment);
    groups.set(key, group);
  }
  return groups;
}

function agenticSegmentTitle(segment) {
  const kind = agenticSegmentKind(segment);
  const step = Number(segment?.step || 0) || 0;
  const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
  const streamName = String(output.stream || '').trim();
  const tool = String(segment?.tool || '').trim();
  const consoleStream = kind === 'tool_stream' && ['stdout', 'stderr', 'stdin'].includes(streamName) && ['terminal', 'process', 'execute_code'].includes(tool);
  if (kind === 'step_header') return `Step ${step || ''}`;
  if (kind === 'reasoning') return `Reasoning${step ? ` - step ${step}` : ''}`;
  if (kind === 'command') return `Command${tool ? ` - ${tool}` : ''}`;
  if (kind === 'tool_result') return `Result${tool ? ` - ${tool}` : ''}`;
  if (kind === 'tool_stream') return `${consoleStream ? 'Console' : 'Stream'}${streamName ? ` ${streamName}` : ''}`;
  if (kind === 'model_status') return 'LLM result';
  if (kind === 'approval') return 'Approval required';
  if (kind === 'error') return 'Error';
  if (kind === 'recovery') return 'Recovery';
  if (kind === 'context_compression') return '컨텍스트 복구';
  return `Output${step ? ` - step ${step}` : ''}`;
}

function agenticSegmentSummary(segment) {
  const kind = agenticSegmentKind(segment);
  if (kind === 'command') return agenticToolInputSummary(segment?.tool, segment?.input);
  if (kind === 'tool_result') return agenticToolResultSummary(segment?.tool, segment?.output);
  if (kind === 'tool_stream') {
    const output = segment?.output && typeof segment.output === 'object' ? segment.output : {};
    const text = String(output.text || segment?.text || '').trim();
    return agenticInlineSummary(text, 180);
  }
  if (kind === 'model_status') return segment?.text || agenticModelStepSummary(segment?.output);
  return agenticInlineSummary(segment?.text || '', 180);
}

function agenticStepActivitySummary(segments) {
  const rows = Array.isArray(segments) ? segments : [];
  const counts = rows.reduce((acc, segment) => {
    const kind = agenticSegmentKind(segment);
    acc[kind] = Number(acc[kind] || 0) + 1;
    return acc;
  }, {});
  const countParts = [
    counts.command ? `${counts.command} command${counts.command === 1 ? '' : 's'}` : '',
    counts.tool_stream ? `${counts.tool_stream} stream${counts.tool_stream === 1 ? '' : 's'}` : '',
    counts.tool_result ? `${counts.tool_result} result${counts.tool_result === 1 ? '' : 's'}` : '',
    counts.model_status ? 'LLM status' : ''
  ].filter(Boolean);
  const detailParts = rows
    .map((segment) => agenticSegmentSummary(segment))
    .filter(Boolean)
    .slice(0, 2);
  return agenticInlineSummary([...countParts, ...detailParts].join(' | '), 260);
}

function agenticStepActivityTone(segments, isActive) {
  const rows = Array.isArray(segments) ? segments : [];
  if (rows.some((segment) => String(segment?.status || '') === 'failed')) return 'danger';
  if (isActive && rows.some((segment) => ['running', 'streaming'].includes(String(segment?.status || '')))) return 'warning';
  return 'good';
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
  const workspace = document.getElementById('view-workspace');
  const agentic = document.getElementById('view-agentic');
  const knowledge = document.getElementById('view-knowledge');
  const admin = document.getElementById('view-admin');

  workspace.innerHTML = `
    <div class="workspace-shell workspace-console-shell">
      <aside class="panel workspace-conversation-rail nav-thread-panel" aria-labelledby="workspaceSidebarSectionLabel">
        <div class="workspace-rail-header">
          <div class="workspace-rail-heading">
            <p class="eyebrow">CHAT HISTORY</p>
            <div class="workspace-rail-title-row nav-thread-head">
              <h2 id="workspaceSidebarSectionLabel">대화</h2>
              <span class="pill subtle" id="threadCountPill">0개</span>
            </div>
          </div>
          <div class="nav-actions workspace-rail-actions">
            <button id="newThreadBtn" class="ghost-btn workspace-new-thread-btn" type="button">+ 새 대화</button>
          </div>
        </div>
        <label class="field compact-field nav-thread-search workspace-rail-search">
          <span id="workspaceSidebarSearchLabel">대화 검색</span>
          <input id="threadSearch" type="search" autocomplete="off" placeholder="대화 검색" />
        </label>
        <div class="nav-thread-current workspace-rail-current">
          <span class="nav-thread-current-label" id="workspaceSidebarCurrentLabel">현재 대화</span>
          <span class="pill subtle" id="currentThreadPill">default</span>
        </div>
        <nav id="threadList" class="thread-list nav-thread-list workspace-rail-list" aria-label="저장된 대화"></nav>
      </aside>

      <div class="workspace-main-canvas">
        <section class="panel workspace-session-panel" aria-label="현재 대화 설정">
        <div class="workspace-session-header">
          <div class="workspace-session-title-block">
            <p class="eyebrow">WIKI RAG</p>
            <h2>Workspace</h2>
          </div>
        </div>
        <div id="workspaceChatControls" class="workspace-mode-panel workspace-runtime-strip">
          <div class="workspace-runtime-primary-bar">
            <label class="field compact-field workspace-session-model-field model-select-field workspace-primary-model-field">
              <span>모델</span>
              <select id="workspaceModelSelect" aria-label="대화 모델"></select>
            </label>
            <div class="workspace-primary-presets" aria-label="Wiki RAG 프리셋">
              ${Object.keys(SESSION_PRESETS)
                .map(
                  (key) =>
                    `<button type="button" class="session-preset" data-session-preset="${escAttr(key)}">${esc(SESSION_PRESET_LABELS[key] || key)}</button>`
                )
                .join('')}
            </div>
            <button type="button" class="secondary slim-btn workspace-chat-controls-toggle" id="toggleWorkspaceChatControlsBtn" aria-expanded="false" aria-controls="workspaceChatControlsPanel">세부 설정</button>
          </div>
          <section id="workspaceChatControlsPanel" class="workspace-chat-controls-panel" hidden>
            <div class="workspace-chat-controls-grid workspace-runtime-secondary-grid">
              <section class="workspace-runtime-card workspace-runtime-model-card">
                <span class="workspace-runtime-label">모델 관리</span>
                <div class="workspace-model-maintenance">
                  <button type="button" class="secondary slim-btn" id="refreshModelListBtn">모델 새로고침</button>
                  <span id="workspaceModelNotice" class="notice neutral workspace-session-notice">모델 목록을 준비 중입니다.</span>
                </div>
              </section>
              <section class="workspace-runtime-card workspace-runtime-tuning-card workspace-runtime-controls-block">
                <div class="workspace-runtime-tuning-row workspace-runtime-tuning-head">
                  <span class="workspace-runtime-label">응답 방식</span>
                  <span class="workspace-runtime-help">현재 대화에만 적용됩니다.</span>
                </div>
                <div class="workspace-runtime-tuning-row workspace-runtime-tuning-controls">
                  <div class="workspace-runtime-inline-controls">
                    <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                      <span>통합 RAG</span>
                      <input id="sessionRagEnabled" type="checkbox" />
                    </label>
                    <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                      <span>실시간 응답</span>
                      <input id="sessionStream" type="checkbox" />
                    </label>
                  </div>
                  <div class="workspace-topk-grid">
                    <label class="field compact-field workspace-range-field">
                      <span>근거 Top-K</span>
                      <div class="workspace-range-control">
                        <input id="sessionDocTopK" type="number" min="1" max="50" aria-label="근거 Top-K 값" />
                        <input id="sessionDocTopKRange" type="range" min="1" max="50" step="1" aria-label="근거 Top-K 범위" />
                      </div>
                    </label>
                  </div>
                </div>
              </section>
            </div>
          </section>
        </div>
        </section>

        <section class="panel conversation-panel chat-stage-panel workspace-chat-layout" aria-labelledby="workspaceConversationTitle">
        <div class="conversation-stage-head">
          <div>
            <p id="workspaceConversationEyebrow" class="eyebrow">대화</p>
            <h2 id="workspaceConversationTitle">대화 작업면</h2>
            <p id="conversationThreadLabel" class="conversation-thread-label">기본 대화 · 0개 메시지</p>
          </div>
          <div class="conversation-head-actions">
            ${conversationFindToolbarHtml('workspace')}
            <div id="conversationStatusStrip" class="conversation-status-strip"></div>
          </div>
        </div>
        <div class="chat-scroll-wrap workspace-message-stage">
          <div id="chatMessages" class="messages chat-messages" role="log" aria-label="대화 메시지" aria-live="polite"></div>
        </div>

        <div class="composer-shell" data-workspace-mode="chat">
          <label class="composer-field">
            <span id="workspaceComposerLabel" class="composer-label">질문</span>
            <div id="chatAttachmentPreview" class="chat-attachment-preview hidden"></div>
            <div class="composer-input-shell">
              <textarea id="chatPrompt" placeholder="메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈"></textarea>
              <button type="button" id="attachChatImageBtn" class="composer-attach-btn" title="Attach file" aria-label="Attach file">
                <span aria-hidden="true">+</span>
              </button>
              <input id="chatFileInput" type="file" accept="${CHAT_ATTACHMENT_ACCEPT}" multiple hidden />
              <button type="button" id="sendChatBtn" class="composer-send-btn">보내기</button>
            </div>
          </label>
          <div class="composer-footer">
            <div class="composer-meta">
              <span id="chatSystemMessage" class="notice neutral">준비됨</span>
              <span id="workspaceComposerMeta" class="composer-tip"></span>
            </div>
            <div class="toolbar wrap workspace-composer-secondary-actions">
              <button type="button" class="secondary slim-btn" id="clearChatPromptBtn">비우기</button>
            </div>
          </div>
        </div>
        </section>
      </div>

    </div>
  `;
  syncWorkspaceStatusPanel();
  if (agentic) {
    agentic.innerHTML = '';
    renderAgenticView();
  }

  knowledge.innerHTML = `
    <section class="panel knowledge-shell-panel">
      <div class="knowledge-shell-header">
        <div class="knowledge-shell-toolbar">
          <div class="knowledge-shell-actions">
            <div class="segmented-control knowledge-tab-switch">
              <button type="button" class="secondary" data-knowledge-tab="wiki">Wiki</button>
              <button type="button" class="secondary" data-knowledge-tab="raw">Sources</button>
            </div>
            <div class="toolbar wrap knowledge-shell-action-buttons">
              <button type="button" class="secondary" data-wiki-import-markdown-folder>Markdown 가져오기</button>
              <button type="button" data-wiki-refresh="all">새로고침</button>
            </div>
          </div>
        </div>
        <div id="knowledgeOpsBoard" class="knowledge-ops-board"></div>
        <div class="knowledge-stage-summary" id="knowledgeSummary"></div>
      </div>
      <div class="knowledge-stage-body">
        <aside class="knowledge-sidebar">
          <div id="knowledgeSidebar"></div>
        </aside>
        <section class="knowledge-detail">
          <div class="knowledge-status-panel hidden" hidden>
            <span id="ingestResultNotice" class="notice neutral"></span>
          </div>
          <div id="knowledgeDetail" class="knowledge-detail-host"></div>
        </section>
      </div>
    </section>
  `;

  admin.innerHTML = `
    <div class="admin-shell admin-console">
      ${adminCommandBarHtml()}
      <section class="panel admin-overview-panel">
        <div id="adminOverview" class="admin-overview-grid"></div>
      </section>
      ${adminSubnavHtml()}
      <div class="admin-section-host">
        <section class="admin-subpage" id="admin-panel-runtime" data-admin-section-panel="runtime" role="tabpanel" aria-labelledby="admin-tab-runtime">
          <div class="admin-config-grid admin-runtime-grid admin-runtime-layout">
            <div class="admin-runtime-upstream">
              ${adminConnectionSettingsHtml()}
            </div>
            <div class="admin-runtime-support">
              ${adminEndpointSettingsHtml()}
              ${adminTokenSettingsHtml()}
            </div>
          </div>
        </section>
        <section class="admin-subpage" id="admin-panel-retrieval" data-admin-section-panel="retrieval" role="tabpanel" aria-labelledby="admin-tab-retrieval">
          <div class="admin-retrieval-layout">
            ${adminRagSettingsHtml()}
            ${adminVectorSettingsHtml()}
          </div>
        </section>
        <section class="admin-subpage" id="admin-panel-skills" data-admin-section-panel="skills" role="tabpanel" aria-labelledby="admin-tab-skills">
          ${adminSkillsHtml()}
        </section>
        <section class="admin-subpage" id="admin-panel-tools" data-admin-section-panel="tools" role="tabpanel" aria-labelledby="admin-tab-tools">
          ${adminAgenticToolsHtml()}
        </section>
        <section class="admin-subpage" id="admin-panel-mcp" data-admin-section-panel="mcp" role="tabpanel" aria-labelledby="admin-tab-mcp">
          ${adminMcpManagementHtml()}
        </section>
        <section class="admin-subpage" id="admin-panel-history" data-admin-section-panel="history" role="tabpanel" aria-labelledby="admin-tab-history">
          ${adminHistoryReviewHtml()}
        </section>
        <section class="admin-subpage" id="admin-panel-advanced" data-admin-section-panel="advanced" role="tabpanel" aria-labelledby="admin-tab-advanced">
          ${adminAdvancedSettingsHtml()}
        </section>
      </div>
    </div>
  `;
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
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderAdminUi();
  renderAdminOverview();
  renderWorkspaceConversation();
  afterConversationRender(() => syncVisibleConversationFindHighlights({ scroll: false }), 2);
}

function getThreadGroups(messages, threadRows = []) {
  const byThread = new Map();
  for (const row of Array.isArray(threadRows) ? threadRows : []) {
    const threadId = String(row?.thread_id || '').trim();
    if (!threadId) continue;
    byThread.set(threadId, {
      messages: [],
      updatedAt: Number(row?.updated_at || 0)
    });
  }

  for (const msg of messages) {
    const threadId = String(msg.thread_id || 'default');
    if (!byThread.has(threadId)) {
      byThread.set(threadId, { messages: [], updatedAt: 0 });
    }
    const bucket = byThread.get(threadId);
    bucket.messages.push(msg);
    bucket.updatedAt = Math.max(bucket.updatedAt, Number(msg?.created_at || 0));
  }

  const groups = Array.from(byThread.entries()).map(([threadId, bucket]) => {
    const sorted = [...(bucket?.messages || [])].sort((a, b) => a.created_at - b.created_at);
    return {
      threadId,
      messages: sorted,
      updatedAt: Math.max(Number(bucket?.updatedAt || 0), Number(sorted[sorted.length - 1]?.created_at || 0))
    };
  });

  groups.sort((a, b) => b.updatedAt - a.updatedAt);
  return groups;
}

function historyMessageKey(message) {
  const messageId = String(message?.message_id || '').trim();
  if (messageId) return `id:${messageId}`;
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : {};
  const clientRequestId = String(metadata.client_request_id || metadata.clientRequestId || '').trim();
  if (clientRequestId) {
    return [
      'client',
      String(message?.thread_id || 'default'),
      String(message?.role || ''),
      clientRequestId
    ].join(':');
  }
  return [
    'fallback',
    String(message?.thread_id || 'default'),
    String(message?.role || ''),
    String(message?.created_at || ''),
    String(message?.content || '').slice(0, 80)
  ].join(':');
}

function mergeHistoryMessages(...lists) {
  const merged = new Map();
  for (const list of lists) {
    for (const message of Array.isArray(list) ? list : []) {
      const key = historyMessageKey(message);
      const existing = merged.get(key);
      merged.set(key, existing ? { ...existing, ...message } : message);
    }
  }
  return Array.from(merged.values());
}

function resolveActiveThreadId(groups, preferredThreadId = '') {
  const rows = Array.isArray(groups) ? groups : [];
  const preferredId = String(preferredThreadId || '').trim();
  if (preferredId && rows.some((row) => row.threadId === preferredId)) {
    return preferredId;
  }
  if (preferredId && preferredId.startsWith('thread-')) {
    return preferredId;
  }

  const currentId = String(state.threadId || '').trim();
  if (currentId && rows.some((row) => row.threadId === currentId)) {
    return currentId;
  }

  return rows[0]?.threadId || currentId || 'default';
}

function renderThreadList() {
  const list = document.getElementById('threadList');
  const countPill = document.getElementById('threadCountPill');
  const currentPill = document.getElementById('currentThreadPill');
  const searchInput = document.getElementById('threadSearch');
  if (!list || !countPill || !currentPill) return;
  if (searchInput && searchInput.value !== state.threadQuery) {
    searchInput.value = state.threadQuery;
  }

  const allRows = [...state.threads];
  if (!allRows.some((row) => row.threadId === state.threadId)) {
    allRows.unshift({ threadId: state.threadId, messages: [], updatedAt: Date.now() });
  }
  const rows = filteredThreads();

  countPill.textContent = state.threadQuery.trim() ? `${rows.length}/${allRows.length}` : `${rows.length}개`;
  currentPill.textContent = currentThreadTitle();
  currentPill.title = state.threadId;

  if (!rows.length) {
    list.innerHTML = `<p class="empty-note">${state.threadQuery.trim() ? '검색 결과가 없습니다.' : '대화가 아직 없습니다.'}</p>`;
    return;
  }

  list.innerHTML = rows
    .map((row) => {
      const active = row.threadId === state.threadId ? 'active' : '';
      const title = threadDisplayTitle(row);
      const preview = latestThreadPreview(row.messages);
      const time = formatTime(row.updatedAt);
      return `
        <button type="button" class="thread-item ${active}" data-thread-id="${escAttr(row.threadId)}" title="${escAttr(`${title} · ${preview} · ${row.threadId}`)}" ${active ? 'aria-current="true"' : ''}>
          <span class="thread-item-title-row">
            <span class="thread-item-title">${esc(title)}</span>
            <span class="thread-item-time">${esc(time || '-')}</span>
          </span>
          <span class="thread-item-preview">${esc(preview)}</span>
        </button>
      `;
    })
    .join('');
}

function renderWorkspaceSidebar() {
  syncWorkspaceSidebarMode();
  const workspaceViewActive = state.view === 'workspace';
  const navActions = document.querySelector('.nav-actions');
  const navThreadPanel = document.querySelector('.nav-thread-panel');
  const currentRow = document.querySelector('.nav-thread-current');
  const newButton = document.getElementById('newThreadBtn');
  const sectionLabel = document.getElementById('workspaceSidebarSectionLabel');
  const searchLabel = document.getElementById('workspaceSidebarSearchLabel');
  const currentLabel = document.getElementById('workspaceSidebarCurrentLabel');
  const searchInput = document.getElementById('threadSearch');

  if (navActions) navActions.classList.toggle('hidden', !workspaceViewActive);
  if (navThreadPanel) navThreadPanel.classList.toggle('hidden', !workspaceViewActive);
  if (!workspaceViewActive) return;
  if (currentRow) currentRow.classList.toggle('hidden', false);
  if (newButton) newButton.textContent = '+ 새 대화';
  if (sectionLabel) sectionLabel.textContent = '대화';
  if (searchLabel) searchLabel.textContent = '대화 검색';
  if (currentLabel) currentLabel.textContent = '현재 대화';
  if (searchInput) searchInput.placeholder = '대화 검색';
  renderThreadList();
}

function mountChatWikiSaveActions(box, messages) {
  if (!box) return;
  if (!box.__chatWikiActionObserver && typeof MutationObserver === 'function') {
    const observer = new MutationObserver(() => {
      if (box.__chatWikiActionFrame) return;
      box.__chatWikiActionFrame = window.requestAnimationFrame(() => {
        box.__chatWikiActionFrame = 0;
        mountChatWikiSaveActions(box, [...state.messages, ...state.pendingMessages]);
      });
    });
    observer.observe(box, { childList: true, subtree: true });
    box.__chatWikiActionObserver = observer;
  }
  const articles = Array.from(box.querySelectorAll('article.message'));
  (Array.isArray(messages) ? messages : []).forEach((message, index) => {
    if (message?.role !== 'assistant' || message?.streaming || !String(message?.content || '').trim()) return;
    const article = articles[index];
    if (!article) return;
    let footer = article.querySelector('.message-footer');
    if (!footer) {
      footer = document.createElement('div');
      footer.className = 'message-footer';
      article.appendChild(footer);
    }
    if (!article.querySelector('[data-chat-save-wiki]')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'message-action chat-save-wiki-action';
      button.dataset.chatSaveWiki = String(index);
      button.textContent = 'Wiki에 저장';
      footer.prepend(button);
    }
    if (!article.querySelector('[data-chat-source-strip]')) {
      const citations = Object.values(buildRagCitationMap(messageRagTrace(message), message?.content));
      if (citations.length) {
        const strip = document.createElement('section');
        strip.className = 'chat-source-strip';
        strip.dataset.chatSourceStrip = String(index);
        strip.setAttribute('aria-label', `답변 근거 ${citations.length}개`);
        const label = document.createElement('span');
        label.className = 'chat-source-strip-label';
        label.textContent = `근거 ${citations.length}개`;
        const list = document.createElement('div');
        list.className = 'chat-source-strip-list';
        citations.forEach((citation) => {
          const citationId = normalizeRagCitationId(citation?.citation_id);
          if (!citationId) return;
          const sourceButton = document.createElement('button');
          sourceButton.type = 'button';
          sourceButton.className = 'message-source-chip';
          sourceButton.textContent = `${citationId} · ${citation?.title || citation?.wiki_path || '검색 근거'}`;
          sourceButton.title = citation?.wiki_path || citation?.source_uri || citation?.section_path || citation?.title || citationId;
          sourceButton.addEventListener('click', () => {
            window.dispatchEvent(new CustomEvent('chat:citation-click', {
              detail: { citationId, citation }
            }));
          });
          list.appendChild(sourceButton);
        });
        strip.append(label, list);
        article.insertBefore(strip, footer);
      }
    }
  });
}

function chatWikiDraftTitle(message) {
  const content = String(message?.content || '').trim();
  const heading = content.match(/^#{1,3}\s+(.+)$/m)?.[1]?.trim();
  if (heading) return heading.slice(0, 100);
  const firstLine = content.split(/\r?\n/).map((line) => line.replace(/^[-*>#\s]+/, '').trim()).find(Boolean) || 'Chat Wiki';
  return firstLine.slice(0, 100);
}

function closeChatWikiDraftModal() {
  document.getElementById('chatWikiDraftModal')?.remove();
  state.chatWikiDraft = null;
}

async function buildChatWikiDraft(message) {
  const citationMap = buildRagCitationMap(messageRagTrace(message), message?.content);
  const citations = Object.values(citationMap);
  const citationDocs = await Promise.all(citations.map(async (citation) => {
    const pathValue = String(citation?.wiki_path || wikiPathFromCitation(citation)).trim();
    if (!pathValue || typeof window.appApi?.wikiGetDoc !== 'function') return { citation, doc: null };
    try {
      return { citation, doc: await window.appApi.wikiGetDoc({ path: pathValue }) };
    } catch {
      return { citation, doc: null };
    }
  }));
  const sources = [];
  citationDocs.forEach(({ citation, doc }) => {
    const wikiPath = String(doc?.path || citation?.wiki_path || '').trim();
    const rawLinks = wikiDocSourceLinks(doc);
    if (rawLinks.length) {
      rawLinks.forEach((link) => sources.push({
        key: `raw:${link.raw_path}`,
        path: link.raw_path,
        title: link.title || link.raw_path,
        kind: 'raw',
        sourceRevision: Number(link.raw_revision || link.source_revision || link.raw?.source_revision || 1),
        sourceHash: String(link.raw_hash || link.source_hash || link.raw?.content_hash || ''),
        citationId: citation?.citation_id || '',
        wikiPath
      }));
    } else if (wikiPath) {
      sources.push({
        key: `wiki:${wikiPath}`,
        path: wikiPath,
        title: doc?.title || citation?.title || wikiPath,
        kind: 'wiki',
        citationId: citation?.citation_id || '',
        wikiPath
      });
    }
  });
  const uniqueSources = [...new Map(sources.map((source) => [source.key, source])).values()];
  const title = chatWikiDraftTitle(message);
  const citationRefs = [...new Map(uniqueSources
    .filter((source) => source.wikiPath)
    .map((source) => [source.wikiPath, source])).values()]
    .map((source) => `- [[${source.wikiPath}|${source.title || source.wikiPath}]]${source.citationId ? ` (${source.citationId})` : ''}`);
  const answerBody = String(message?.content || '').trim();
  return {
    title,
    path: `wiki/chat/${slugifyClient(title, `chat-${Date.now()}`)}.md`,
    bodyMarkdown: citationRefs.length ? `${answerBody}\n\n## 근거 Wiki\n\n${citationRefs.join('\n')}` : answerBody,
    summary: title,
    tags: ['chat-filing'],
    managementMode: 'hybrid',
    sources: uniqueSources
  };
}

async function showChatWikiDraftModal(message) {
  closeChatWikiDraftModal();
  try {
    const draft = await buildChatWikiDraft(message);
    state.chatWikiDraft = draft;
    const modal = document.createElement('div');
    modal.id = 'chatWikiDraftModal';
    modal.className = 'knowledge-modal-backdrop chat-wiki-draft-backdrop';
    modal.innerHTML = `
      <section class="knowledge-modal-card chat-wiki-draft-card" role="dialog" aria-modal="true" aria-label="Chat 답변을 Wiki에 저장" tabindex="-1">
        <header class="chat-wiki-draft-head">
          <div><p class="eyebrow">선택적 Wiki filing</p><h2>Chat 답변을 Wiki에 저장</h2><p class="panel-copy">자동 저장하지 않습니다. 제목, 경로, 본문과 연결할 citation Source를 검토하세요.</p></div>
          <button type="button" class="secondary" data-chat-wiki-draft-close>닫기</button>
        </header>
        <div class="knowledge-modal-body chat-wiki-draft-body">
          <div class="field-grid two">
            <label class="field"><span>제목</span><input id="chatWikiDraftTitle" value="${escAttr(draft.title)}" /></label>
            <label class="field"><span>Wiki Path</span><input id="chatWikiDraftPath" value="${escAttr(draft.path)}" /></label>
            <label class="field"><span>요약</span><input id="chatWikiDraftSummary" value="${escAttr(draft.summary)}" /></label>
            <label class="field"><span>관리 방식</span><select id="chatWikiDraftManagement"><option value="hybrid" selected>혼합 관리</option><option value="human_curated">사람 관리</option><option value="llm_managed">LLM 관리</option></select></label>
          </div>
          <section class="chat-wiki-source-review">
            <div class="knowledge-markdown-head"><span>연결 citation Source</span><span class="pill subtle">${esc(formatNumber(draft.sources.length))}</span></div>
            ${draft.sources.length ? `<div class="chat-wiki-source-list">${draft.sources.map((source, index) => `
              <label class="chat-wiki-source-row">
                <input type="checkbox" data-chat-wiki-source="${escAttr(String(index))}" checked />
                <span><strong>${esc(source.title)}</strong><small>${esc([source.citationId, source.kind, source.path].filter(Boolean).join(' · '))}</small></span>
              </label>
            `).join('')}</div>` : '<p class="empty-note compact">이 답변에는 연결 가능한 citation Source가 없습니다. 독립 Wiki로 저장할 수 있습니다.</p>'}
          </section>
          <label class="field knowledge-modal-editor-field"><span>본문 Markdown</span><textarea id="chatWikiDraftBody" spellcheck="false">${esc(draft.bodyMarkdown)}</textarea></label>
        </div>
        <footer class="toolbar wrap chat-wiki-draft-actions">
          <button type="button" class="secondary" data-chat-wiki-draft-close>취소</button>
          <button type="button" data-chat-wiki-draft-save>검토한 내용으로 Wiki 저장</button>
        </footer>
      </section>
    `;
    document.body.appendChild(modal);
    modal.querySelector('.chat-wiki-draft-card')?.focus();
    modal.addEventListener('click', (event) => {
      if (event.target.closest('[data-chat-wiki-draft-close]')) {
        closeChatWikiDraftModal();
        return;
      }
      if (event.target.closest('[data-chat-wiki-draft-save]')) {
        const title = document.getElementById('chatWikiDraftTitle')?.value?.trim() || '';
        const pathValue = document.getElementById('chatWikiDraftPath')?.value?.trim() || '';
        const summary = document.getElementById('chatWikiDraftSummary')?.value || '';
        const bodyMarkdown = document.getElementById('chatWikiDraftBody')?.value || '';
        const managementMode = document.getElementById('chatWikiDraftManagement')?.value || 'hybrid';
        const selectedSources = Array.from(modal.querySelectorAll('[data-chat-wiki-source]:checked'))
          .map((checkbox) => draft.sources[Number(checkbox.dataset.chatWikiSource || -1)])
          .filter(Boolean);
        if (!title || !pathValue || !bodyMarkdown.trim()) {
          showChatNotice('제목, Wiki Path, 본문을 확인하세요.', 'warning');
          return;
        }
        const saveButton = modal.querySelector('[data-chat-wiki-draft-save]');
        if (saveButton) saveButton.disabled = true;
        void (async () => {
          try {
            const rawSources = selectedSources.filter((source) => source.kind === 'raw');
            const out = await window.appApi.wikiCreateDoc({
              layer: 'wiki',
              path: pathValue,
              title,
              type: wikiTypeFromPath(pathValue),
              category: wikiTypeFromPath(pathValue),
              summary,
              tags: draft.tags,
              bodyMarkdown,
              status: 'active',
              managementMode,
              management_mode: managementMode,
              editOrigin: 'chat_filing',
              changeSummary: 'file reviewed assistant answer',
              sourcePath: rawSources[0]?.path || '',
              sourceRevision: rawSources[0]?.sourceRevision || 1,
              sourceHash: rawSources[0]?.sourceHash || '',
              sourcePaths: rawSources.map((source) => source.path),
              sourceLinks: rawSources.map((source) => ({
                sourcePath: source.path,
                sourceRevision: source.sourceRevision || 1,
                sourceHash: source.sourceHash || '',
                citationId: source.citationId,
                wikiPath: source.wikiPath
              })),
              citationSources: selectedSources
            });
            if (out?.status === 'split_required') {
              throw new Error('Wiki 본문이 너무 큽니다. 답변을 나누어 저장하세요.');
            }
            closeChatWikiDraftModal();
            await refreshWikiState();
            state.knowledgeTab = 'wiki';
            state.wikiSelectedPath = out?.path || pathValue;
            clearWikiEditorMode();
            setView('knowledge');
            if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
            renderKnowledgeWorkbench();
            showIngestNotice('Chat 답변을 검토한 내용으로 Wiki에 저장했습니다.', 'good');
          } catch (err) {
            showChatNotice(`Wiki 저장 실패: ${err.message}`, 'danger');
            if (saveButton) saveButton.disabled = false;
          }
        })();
      }
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeChatWikiDraftModal();
    });
  } catch (err) {
    showChatNotice(`Wiki draft 생성 실패: ${err.message}`, 'danger');
  }
}

function renderMessages(options = {}) {
  const box = document.getElementById('chatMessages');
  if (!box) return;

  const scrollEl = workspaceChatScrollElement(box);
  const forceScrollToBottom = Boolean(options.forceScrollToBottom) &&
    (Boolean(options.forceScrollFromAnyPosition) || shouldKeepScrollAtBottom(scrollEl, 24));
  const combined = [...state.messages, ...pendingMessagesForThread(state.threadId)];
  const hasStreamingMessage = combined.some((msg) => Boolean(msg?.streaming));
  const shouldStickToBottom = hasStreamingMessage &&
    (state.workspaceChatPinnedToBottom || shouldKeepScrollAtBottom(scrollEl, 24));
  const previousScrollTop = workspaceChatScrollTopBeforeRender(scrollEl);

  if (!combined.length) {
    window.ChatMarkdownViewer?.unmountConversation?.(box);
    box.innerHTML = emptyConversationHtml();
    bindEmptyConversationActions(box);
  } else if (window.ChatMarkdownViewer?.renderConversation) {
    window.ChatMarkdownViewer.renderConversation(box, {
      messages: combined.map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const ragTrace = messageRagTrace(msg);
        const thinking = role === 'assistant' ? messageThinkingContent(msg) : '';
        const content = role === 'assistant'
          ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${ragTracePrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
          : String(msg.content || '');
        return {
          id: String(msg.message_id || msg.id || `${msg.created_at || 'msg'}-${role}`),
          role,
          content,
          thinking,
          created_at: msg.created_at,
          streaming: Boolean(msg.streaming),
          attachments: role === 'user' ? messageAttachments(msg) : [],
          citations: role === 'assistant' ? buildRagCitationMap(ragTrace, msg.content) : {}
        };
      }),
      emptyText: '첫 질문을 보내면 이곳에 대화가 쌓입니다.'
    });
  } else {
    box.innerHTML = combined
      .map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const roleName = role === 'user' ? 'You' : 'Assistant';
        const streaming = msg.streaming ? '<span class="message-streaming">streaming</span>' : '';
        const thinking = role === 'assistant' ? messageThinkingContent(msg) : '';
        const content = role === 'assistant'
          ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${ragTracePrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
          : String(msg.content || '');
        const attachments = role === 'user' ? messageAttachments(msg) : [];
        const attachmentHtml = attachments.length
          ? `<div class="message-attachments">${attachments.map((attachment) => {
              if (String(attachment?.kind || '') === 'text') {
                const label = attachment.name || 'attached text';
                const detail = `${attachment.mime || 'text'}${attachment.textLength ? ` · ${formatCharsCompact(attachment.textLength)}` : ''}`;
                return `
                  <figure class="message-attachment text-attachment">
                    <span class="message-attachment-icon" aria-hidden="true">TXT</span>
                    <figcaption><span title="${escAttr(label)}">${esc(label)}</span><small>${esc(detail)}</small></figcaption>
                  </figure>
                `;
              }
              const src = attachment.thumbnailDataUrl || '';
              if (!src) return '';
              return `<figure class="message-attachment"><img src="${escAttr(src)}" alt="${escAttr(attachment.name || 'attached image')}" /></figure>`;
            }).join('')}</div>`
          : '';
        const thinkingHtml = thinking
          ? `<details class="message-think-details"><summary class="message-think-summary"><span class="message-think-title">Thinking</span></summary><div class="message-think-body"><pre>${esc(thinking)}</pre></div></details>`
          : '';
        return `
          <article class="message ${role}">
            <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(msg.created_at))}</span>${streaming}</span>
            <div class="message-body">${attachmentHtml}${thinkingHtml}${esc(content)}</div>
          </article>
        `;
      })
      .join('');
  }

  mountChatWikiSaveActions(box, combined);
  afterConversationRender(() => mountChatWikiSaveActions(box, combined), hasStreamingMessage ? 8 : 2);

  restoreWorkspaceChatScrollAfterRender(workspaceChatScrollElement(box), {
    forceScrollToBottom,
    shouldStickToBottom,
    previousScrollTop,
    scrollFrameCount: hasStreamingMessage ? 8 : 2
  });
  const find = conversationFindState('workspace');
  if (find.open && String(find.query || '').trim()) {
    afterConversationRender(() => syncConversationFindHighlights('workspace', { scroll: false }), hasStreamingMessage ? 8 : 2);
  }
}

function closeChatCitationModal() {
  const modal = document.getElementById('chatCitationModal');
  if (!modal) return;
  modal.querySelectorAll('[data-chat-citation-markdown]').forEach((host) => {
    if (window.ChatMarkdownViewer?.unmountMarkdown) {
      window.ChatMarkdownViewer.unmountMarkdown(host);
    }
  });
  modal.remove();
}

function citationMetaHtml(citation, doc) {
  const rows = [
    ['Citation', citation?.citation_id || ''],
    ['Path', doc?.path || citation?.wiki_path || ''],
    ['Source', citation?.source_uri || ''],
    ['MCP server', citation?.mcp_server_title || citation?.mcp_server_id || ''],
    ['MCP tool', citation?.mcp_tool_name || ''],
    ['Result', citation?.matched_child_id || ''],
    ['Lines', citation?.start_line && citation?.end_line ? `${citation.start_line}-${citation.end_line}` : ''],
    ['Pack', citation?.pack || '']
  ].filter((row) => String(row[1] || '').trim());
  return rows.length
    ? `<dl class="chat-citation-meta">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`
    : '';
}

function showChatCitationModal({ citationId, citation, doc }) {
  closeChatCitationModal();
  const pathValue = String(doc?.path || citation?.wiki_path || '').trim();
  const title = String(doc?.title || citation?.title || citationId || '근거 문서').trim();
  const markdown = String(doc?.body_markdown || doc?.bodyMarkdown || doc?.body_text || '').trim();
  const modal = document.createElement('div');
  modal.id = 'chatCitationModal';
  modal.className = 'knowledge-modal-backdrop chat-citation-backdrop';
  modal.innerHTML = `
    <section class="knowledge-modal-card chat-citation-modal-card" role="dialog" aria-modal="true" aria-label="${escAttr(`${citationId} 근거 문서`)}" tabindex="-1">
      <div class="chat-citation-modal-head">
        <div>
          <p class="eyebrow">${esc(citationId)}</p>
          <h2>${esc(title)}</h2>
        </div>
        <div class="toolbar wrap">
          ${pathValue ? `<button type="button" class="secondary" data-chat-citation-open-doc="${escAttr(pathValue)}">Knowledge에서 열기</button>` : ''}
          <button type="button" class="secondary" data-chat-citation-close>닫기</button>
        </div>
      </div>
      ${citationMetaHtml(citation, doc)}
      <div class="knowledge-modal-body chat-citation-modal-body">
        <div class="wiki-markdown-render-host chat-citation-markdown" data-chat-citation-markdown></div>
      </div>
    </section>
  `;
  document.body.appendChild(modal);

  const markdownHost = modal.querySelector('[data-chat-citation-markdown]');
  if (window.ChatMarkdownViewer?.renderMarkdown && markdownHost) {
    window.ChatMarkdownViewer.renderMarkdown(markdownHost, {
      content: markdown,
      emptyText: '본문이 없습니다.'
    });
  } else if (markdownHost) {
    markdownHost.innerHTML = markdown
      ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
      : '<p class="empty-note">본문이 없습니다.</p>';
  }

  modal.addEventListener('click', (event) => {
    const closeTarget = event.target.closest('[data-chat-citation-close]');
    if (closeTarget) {
      closeChatCitationModal();
      return;
    }

    const openDocButton = event.target.closest('[data-chat-citation-open-doc]');
    if (openDocButton) {
      const nextPath = String(openDocButton.dataset.chatCitationOpenDoc || '').trim();
      closeChatCitationModal();
      if (!nextPath) return;
      state.wikiSelectedPath = nextPath;
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      setView('knowledge');
      void loadWikiDocDetail(nextPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
    }
  });
  const modalCard = modal.querySelector('.chat-citation-modal-card');
  if (modalCard && typeof modalCard.focus === 'function') {
    try {
      modalCard.focus({ preventScroll: true });
    } catch {
      modalCard.focus();
    }
  }
}

async function handleChatCitationClick(event) {
  const detail = event?.detail && typeof event.detail === 'object' ? event.detail : {};
  const citationId = normalizeRagCitationId(detail.citationId || detail.citation?.citation_id);
  const citation = detail.citation && typeof detail.citation === 'object' ? detail.citation : null;
  if (!citationId || !citation) {
    showChatNotice('근거 정보를 찾을 수 없습니다.', 'warning');
    return;
  }
  const wikiPath = String(citation.wiki_path || wikiPathFromCitation(citation)).trim();
  if (!wikiPath) {
    if (String(citation.source_uri || '').startsWith('mcp://')) {
      const mcpSummary = [
        `# ${citation.title || `${citationId} MCP 근거`}`,
        '',
        '> 이 근거는 Chat 요청 시 읽기 전용 MCP 검색에서 가져왔으며 Wiki에 영구 복사하지 않았습니다.',
        '',
        `- Source: ${citation.source_uri}`,
        citation.mcp_server_title || citation.mcp_server_id ? `- Server: ${citation.mcp_server_title || citation.mcp_server_id}` : '',
        citation.mcp_tool_name ? `- Tool: ${citation.mcp_tool_name}` : '',
        citation.section_path ? `- Section: ${citation.section_path}` : ''
      ].filter(Boolean).join('\n');
      showChatCitationModal({
        citationId,
        citation,
        doc: { title: citation.title || `${citationId} MCP 근거`, body_markdown: mcpSummary }
      });
      return;
    }
    showChatNotice(`${citationId}는 열 수 있는 Wiki 문서가 아닙니다.`, 'warning');
    return;
  }

  try {
    const doc = await window.appApi.wikiGetDoc({ path: wikiPath });
    if (!doc) {
      showChatNotice(`${citationId} 문서를 찾을 수 없습니다: ${wikiPath}`, 'warning');
      return;
    }
    showChatCitationModal({ citationId, citation: { ...citation, wiki_path: wikiPath }, doc });
  } catch (err) {
    showChatNotice(`근거 문서 열기 실패: ${err.message}`, 'danger');
  }
}

function renderKnowledgeSummary() {
  const el = document.getElementById('knowledgeSummary');
  const opsBoard = document.getElementById('knowledgeOpsBoard');
  if (opsBoard) opsBoard.innerHTML = '';
  if (el) el.innerHTML = '';
  renderSidebarSummary();
}

function renderWorkspaceModeUi() {
  const chatControlsExpanded = workspaceChatControlsExpanded();
  const chatControls = document.getElementById('workspaceChatControls');
  const chatControlsPanel = document.getElementById('workspaceChatControlsPanel');
  const chatToggle = document.getElementById('toggleWorkspaceChatControlsBtn');
  const eyebrow = document.getElementById('workspaceConversationEyebrow');
  const title = document.getElementById('workspaceConversationTitle');
  const composerLabel = document.getElementById('workspaceComposerLabel');
  const shell = document.querySelector('.workspace-shell');
  const conversationPanel = document.querySelector('.conversation-panel');
  const composerShell = document.querySelector('.composer-shell');

  if (shell) shell.dataset.workspaceMode = 'chat';
  if (conversationPanel) conversationPanel.dataset.workspaceMode = 'chat';
  if (composerShell) composerShell.dataset.workspaceMode = 'chat';
  if (chatControls) {
    chatControls.classList.toggle('hidden', false);
    chatControls.hidden = false;
  }
  if (chatControlsPanel) {
    chatControlsPanel.hidden = !chatControlsExpanded;
    chatControlsPanel.classList.toggle('hidden', !chatControlsExpanded);
  }
  if (chatToggle) {
    chatToggle.hidden = false;
    chatToggle.textContent = chatControlsExpanded ? '세부 설정 닫기' : '세부 설정';
    chatToggle.setAttribute('aria-expanded', String(chatControlsExpanded));
  }
  if (eyebrow) eyebrow.textContent = '대화';
  if (title) title.textContent = '대화 작업면';
  if (composerLabel) composerLabel.textContent = '질문';
  renderChatAttachmentPreview();
  renderWorkspaceTuningUi();
  resizeWorkspacePrompt();
}

function renderWorkspaceConversation(options = {}) {
  renderWorkspaceModeUi();
  renderMessages(options);
  syncChatControls();
}

function renderAdminOverview() {
  const el = document.getElementById('adminOverview');
  if (!el) return;

  const cfg = currentConfig();
  const upstream = state.status?.upstream || {};
  const baseUrlField = document.getElementById('adminBaseUrl');
  const modelField = document.getElementById('adminModelSelect');
  const ragEnabledField = document.getElementById('adminRagEnabledDefault');
  const docTopKField = document.getElementById('adminDocTopKDefault');
  const totalCharsField = document.getElementById('adminContextMaxCharsTotal');
  const baseUrl = baseUrlField ? String(baseUrlField.value || '').trim() : String(cfg.upstream?.baseUrl || upstream.appliedBaseUrl || '').trim();
  const upstreamReady = Boolean(baseUrl);
  const tokenReady = Boolean(state.tokenMeta?.exists || upstream.appliedTokenConfigured || upstream.storedTokenExists);
  const selectedModelId = modelField ? String(modelField.value || '').trim() : String(cfg.upstream?.model || state.model || '').trim();
  const modelLabel =
    findAdminModelRecord(selectedModelId)?.label ||
    findModelRecord(selectedModelId)?.label ||
    selectedModelId ||
    state.model ||
    '-';
  const ragEnabled = ragEnabledField ? Boolean(ragEnabledField.checked) : (cfg.rag?.enabledDefault ?? true);
  const docTopK = previewPositiveInt(docTopKField?.value, cfg.rag?.docTopKDefault || 20);
  const totalChars = previewPositiveInt(totalCharsField?.value, cfg.rag?.contextMaxCharsTotal || 64000, 4000);
  const timeoutMs = previewPositiveInt(document.getElementById('adminUpstreamTimeoutMs')?.value, cfg.provider?.upstreamTimeoutMs || 900000);

  el.innerHTML = [
    adminOverviewCardHtml(
      'Upstream',
      upstreamReady ? 'Ready' : 'Setup',
      upstreamReady ? baseUrl : 'Base URL 필요',
      upstreamReady ? 'good' : 'warning',
      upstreamReady ? 'online' : 'needs setup'
    ),
    adminOverviewCardHtml(
      'Token',
      tokenReady ? 'Stored' : 'Missing',
      tokenReady ? 'ready' : 'required',
      tokenReady ? 'good' : 'warning',
      tokenReady ? 'secret ready' : 'missing'
    ),
    adminOverviewCardHtml(
      'Default Model',
      modelLabel,
      cfg.upstream?.profileId ? `profile ${cfg.upstream.profileId} · timeout ${formatNumber(timeoutMs)}ms` : `timeout ${formatNumber(timeoutMs)}ms`,
      '',
      'model'
    ),
    adminOverviewCardHtml(
      'RAG Defaults',
      ragEnabled ? `Wiki ${docTopK}` : 'Off',
      formatCharsCompact(totalChars),
      ragEnabled ? 'good' : 'warning',
      ragEnabled ? 'enabled' : 'disabled'
    ),
    adminOverviewCardHtml(
      'Embedding',
      state.status?.wikiVectorSupport?.ok ? 'Enabled' : 'Disabled',
      state.status?.wikiVectorSupport?.reason || state.status?.wikiVectorSupport?.embeddingProvider || 'disabled',
      state.status?.wikiVectorSupport?.ok ? 'good' : '',
      'rerank on'
    )
  ].join('');
  renderAdminVectorStatus();
}

function wikiTabCount(tabId) {
  if (tabId === 'raw') return wikiStatCount('byLayer', 'raw');
  if (tabId === 'wiki') return wikiStatCount('byLayer', 'wiki');
  return null;
}

function renderWikiTabSwitch() {
  return WIKI_TAB_DEFS.map((tab) => {
    const count = wikiTabCount(tab.id);
    return `
      <button type="button" class="secondary" data-knowledge-tab="${escAttr(tab.id)}">
        <span class="knowledge-tab-label">${esc(tab.label)}</span>
        ${count == null ? '' : `<span class="knowledge-tab-count">${esc(formatNumber(count))}</span>`}
      </button>
    `;
  }).join('');
}

function wikiSearchMatches(row, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return [
    row?.title,
    row?.path,
    row?.source_uri,
    row?.summary,
    row?.body_text,
    row?.body_markdown,
    Array.isArray(row?.tags) ? row.tags.join(' ') : row?.tags_text
  ].some((value) => String(value || '').toLowerCase().includes(q));
}

function wikiPageCategory(row) {
  const value = String(row?.category || row?.type || '').trim();
  return value || 'uncategorized';
}

function wikiSortOrder(row) {
  const n = Number(row?.sort_order ?? row?.sortOrder ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

function wikiPagePathDepth(pathValue) {
  const parts = String(pathValue || '').split('/').filter(Boolean);
  return Math.max(0, parts.length - 1);
}

function compareWikiSidebarRows(a, b) {
  const categoryCompare = wikiPageCategory(a).localeCompare(wikiPageCategory(b), 'ko');
  if (categoryCompare) return categoryCompare;
  const orderCompare = wikiSortOrder(a) - wikiSortOrder(b);
  if (orderCompare) return orderCompare;
  const depthCompare = wikiPagePathDepth(a.path) - wikiPagePathDepth(b.path);
  if (depthCompare) return depthCompare;
  return String(a.path || '').localeCompare(String(b.path || ''), 'ko');
}

function wikiAvailableCategories() {
  const categories = new Set(WIKI_DEFAULT_CATEGORIES);
  wikiDocs()
    .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
    .forEach((row) => categories.add(wikiPageCategory(row)));
  return [...categories].filter(Boolean).sort((a, b) => a.localeCompare(b, 'ko'));
}

function renderWikiCategoryOptions(selectedValue = 'all', options = {}) {
  const selected = String(selectedValue || (options.includeAll ? 'all' : '')).trim();
  const allOption = options.includeAll ? `<option value="all" ${selected === 'all' ? 'selected' : ''}>전체 카테고리</option>` : '';
  return `${allOption}${wikiAvailableCategories().map((category) => `
    <option value="${escAttr(category)}" ${selected === category ? 'selected' : ''}>${esc(category)}</option>
  `).join('')}`;
}

function nextWikiSortOrderForCategory(categoryValue) {
  const category = String(categoryValue || '').trim() || 'uncategorized';
  const maxOrder = wikiDocs()
    .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
    .filter((row) => wikiPageCategory(row) === category)
    .reduce((max, row) => Math.max(max, wikiSortOrder(row)), 0);
  return maxOrder + 10;
}

function wikiSortablePagesForCategory(categoryValue) {
  const category = String(categoryValue || '').trim() || 'uncategorized';
  return wikiDocs()
    .filter((row) => row.layer === 'wiki' && !isAdminWikiSystemPath(row.path))
    .filter((row) => wikiPageCategory(row) === category)
    .sort(compareWikiSidebarRows);
}

function filteredWikiRawDocs() {
  return wikiRowsForLayer('raw')
    .filter((row) => wikiSearchMatches(row, state.wikiRawSearch))
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}

function filteredWikiPages() {
  const categoryFilter = String(state.wikiCategoryFilter || 'all').trim();
  const sourceFilter = String(state.wikiSourceFilter || 'all').trim();
  const tagFilter = String(state.wikiTagFilter || '').trim();
  const sortMode = String(state.wikiSortMode || 'sidebar').trim();
  const searchScope = String(state.wikiSearchScope || 'all').trim();
  const query = String(state.wikiDocSearch || '').trim().toLowerCase();
  const rows = wikiRowsForLayer('wiki')
    .filter((row) => !isAdminWikiSystemPath(row.path))
    .filter((row) => {
      if (!query) return true;
      if (searchScope === 'title') return String(row.title || '').toLowerCase().includes(query);
      if (searchScope === 'tag') return Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '').toLowerCase().includes(query));
      return wikiSearchMatches(row, query);
    })
    .filter((row) => categoryFilter === 'all' || wikiPageCategory(row) === categoryFilter)
    .filter((row) => !tagFilter || (Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '') === tagFilter)))
    .filter((row) => {
      if (sourceFilter === 'linked') return Number(row.source_link_count || row.linked_raw_paths?.length || 0) > 0;
      if (sourceFilter === 'unlinked') return Number(row.source_link_count || row.linked_raw_paths?.length || 0) === 0;
      return true;
    });
  if (sortMode === 'title') {
    return rows.sort((a, b) => String(a.title || a.path || '').localeCompare(String(b.title || b.path || ''), 'ko'));
  }
  if (sortMode === 'updated') {
    return rows.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')) || compareWikiSidebarRows(a, b));
  }
  if (sortMode === 'source') {
    return rows.sort((a, b) => Number(b.source_link_count || 0) - Number(a.source_link_count || 0) || compareWikiSidebarRows(a, b));
  }
  return rows.sort(compareWikiSidebarRows);
}

function isAdminWikiSystemPath(pathValue) {
  return ['schema.md', 'log.md'].includes(String(pathValue || '').trim());
}

function isGeneratedWikiPath(pathValue) {
  return ['index.md', 'log.md'].includes(String(pathValue || '').trim());
}

function canEditWikiDoc(doc) {
  if (!doc) return false;
  if (isGeneratedWikiPath(doc.path)) return false;
  if (doc.layer === 'raw') return true;
  if (doc.layer === 'wiki') return true;
  if (doc.path === 'schema.md') return true;
  return false;
}

function canDeleteWikiDoc(doc) {
  if (!doc) return false;
  return doc.layer !== 'system' && !isGeneratedWikiPath(doc.path) && doc.path !== 'schema.md';
}

function clearWikiEditorMode() {
  state.wikiEditorMode = 'view';
  state.wikiEditingPath = '';
  state.wikiCreateDraft = null;
  clearWikiEditorBaseline();
}

function wikiDocDetailCache() {
  if (!state.wikiDocDetails || typeof state.wikiDocDetails !== 'object') {
    state.wikiDocDetails = {};
  }
  return state.wikiDocDetails;
}

function cacheWikiDocDetail(doc) {
  if (doc?.path) {
    wikiDocDetailCache()[String(doc.path)] = doc;
  }
  return doc || null;
}

function wikiDocs() {
  return Array.isArray(state.wikiDocs) ? state.wikiDocs : [];
}

function wikiFolders(layer = '') {
  const rows = Array.isArray(state.wikiFolders) ? state.wikiFolders : [];
  const layerValue = String(layer || '').trim();
  return layerValue ? rows.filter((row) => String(row.layer || '') === layerValue) : rows;
}

function wikiTreeLayer(layer = 'wiki') {
  return String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
}

function wikiTreeRootPath(layer = 'wiki') {
  return wikiTreeLayer(layer);
}

function normalizeWikiTreeParentPath(layer = 'wiki', parentPath = '') {
  const layerValue = wikiTreeLayer(layer);
  const clean = String(parentPath || layerValue).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === layerValue) return layerValue;
  if (clean.startsWith('raw/') || clean.startsWith('wiki/')) return clean;
  return `${layerValue}/${clean}`;
}

function wikiTreeCacheKey(layer = 'wiki', parentPath = '') {
  const layerValue = wikiTreeLayer(layer);
  return `${layerValue}:${normalizeWikiTreeParentPath(layerValue, parentPath)}`;
}

function wikiTreeChildrenForPath(layer = 'wiki', parentPath = '') {
  const key = wikiTreeCacheKey(layer, parentPath);
  return state.wikiTreeChildrenByPath?.[key] || null;
}

function isWikiTreePathLoading(layer = 'wiki', parentPath = '') {
  const key = wikiTreeCacheKey(layer, parentPath);
  return Boolean(state.wikiTreeLoadingPaths?.[key]);
}

function wikiTreePathError(layer = 'wiki', parentPath = '') {
  const key = wikiTreeCacheKey(layer, parentPath);
  return String(state.wikiTreeErrorByPath?.[key] || '');
}

function mergeWikiDocs(rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  const byPath = new Map(wikiDocs().map((row) => [String(row.path || ''), row]));
  rows.forEach((row) => {
    const pathValue = String(row?.path || '').trim();
    if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
  });
  state.wikiDocs = [...byPath.values()];
}

function mergeWikiFolders(rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  const byPath = new Map(wikiFolders().map((row) => [String(row.path || ''), row]));
  rows.forEach((row) => {
    const pathValue = String(row?.path || '').trim();
    if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
  });
  state.wikiFolders = [...byPath.values()];
}

function mergeWikiRowsByPath(previousRows, nextRows) {
  const byPath = new Map();
  [...(Array.isArray(previousRows) ? previousRows : []), ...(Array.isArray(nextRows) ? nextRows : [])].forEach((row) => {
    const pathValue = String(row?.path || '').trim();
    if (pathValue) byPath.set(pathValue, { ...(byPath.get(pathValue) || {}), ...row });
  });
  return [...byPath.values()];
}

function wikiPathLayer(pathValue, fallbackLayer = 'wiki') {
  const first = String(pathValue || '').replace(/\\/g, '/').split('/').filter(Boolean)[0] || '';
  if (first === 'raw') return 'raw';
  if (first === 'wiki') return 'wiki';
  return wikiTreeLayer(fallbackLayer);
}

function wikiParentFolderPathForDoc(docPath, fallbackLayer = 'wiki') {
  const layerValue = wikiPathLayer(docPath, fallbackLayer);
  const parts = String(docPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return layerValue;
  if (parts[0] !== layerValue) parts.unshift(layerValue);
  parts.pop();
  return normalizeWikiTreeParentPath(layerValue, parts.join('/') || layerValue);
}

function wikiTreeAncestorPaths(folderPath, layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  const parts = normalizeWikiTreeParentPath(layerValue, folderPath).split('/').filter(Boolean);
  const paths = [];
  while (parts.length) {
    paths.push(normalizeWikiTreeParentPath(layerValue, parts.join('/')));
    if (parts.length === 1) break;
    parts.pop();
  }
  if (!paths.includes(layerValue)) paths.push(layerValue);
  return [...new Set(paths)];
}

function wikiTreeRefreshPathsForDocMove(oldPath, newPath, layer = 'wiki') {
  const layerValue = wikiPathLayer(newPath || oldPath, layer);
  const paths = new Set();
  [oldPath, newPath].forEach((pathValue) => {
    const clean = String(pathValue || '').trim();
    if (!clean) return;
    wikiTreeAncestorPaths(wikiParentFolderPathForDoc(clean, layerValue), layerValue)
      .forEach((parentPath) => paths.add(parentPath));
  });
  return [...paths];
}

function removeWikiDocPathFromState(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue) return;
  state.wikiDocs = wikiDocs().filter((row) => String(row.path || '') !== pathValue);
  delete wikiDocDetailCache()[pathValue];
  const stripPayloadDocs = (payload) => {
    if (!payload || !Array.isArray(payload.docs)) return payload;
    const docs = payload.docs.filter((row) => String(row.path || '') !== pathValue);
    return docs.length === payload.docs.length ? payload : { ...payload, docs };
  };
  state.wikiTreeChildrenByPath = Object.fromEntries(
    Object.entries(state.wikiTreeChildrenByPath || {})
      .map(([key, payload]) => [key, stripPayloadDocs(payload)])
  );
  state.wikiFilterDocsByKey = {};
  state.wikiFilterLoadingByKey = {};
  state.wikiFilterErrorByKey = {};
}

function wikiTreeLoadedDocCount(payload) {
  return Array.isArray(payload?.docs) ? payload.docs.length : 0;
}

function wikiTreeHasMoreDocs(payload) {
  if (!payload) return false;
  if (typeof payload.has_more_docs === 'boolean') return payload.has_more_docs;
  return Number(payload.direct_doc_count || 0) > wikiTreeLoadedDocCount(payload);
}

function wikiTreeNextPageOffset(payload) {
  const explicit = Number(payload?.next_page_offset);
  if (Number.isFinite(explicit) && explicit >= 0) return explicit;
  return Math.max(0, Number(payload?.page_offset || 0)) + wikiTreeLoadedDocCount(payload);
}

function cacheWikiTreeChildren(layer, parentPath, payload, options = {}) {
  const layerValue = wikiTreeLayer(layer);
  const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
  const key = wikiTreeCacheKey(layerValue, pathValue);
  const previous = state.wikiTreeChildrenByPath?.[key] || null;
  const append = Boolean(options.append && previous);
  const docs = append
    ? mergeWikiRowsByPath(previous.docs, payload?.docs)
    : (Array.isArray(payload?.docs) ? payload.docs : []);
  const folders = append
    ? mergeWikiRowsByPath(previous.folders, payload?.folders)
    : (Array.isArray(payload?.folders) ? payload.folders : []);
  const normalized = {
    ...(append ? previous : {}),
    ...(payload || {}),
    layer: layerValue,
    parentPath: pathValue,
    folders,
    docs,
    page_offset: append ? Number(previous.page_offset || 0) : Number(payload?.page_offset || 0),
    next_page_offset: Number(payload?.next_page_offset ?? docs.length),
    loaded: true
  };
  state.wikiTreeChildrenByPath = {
    ...(state.wikiTreeChildrenByPath || {}),
    [key]: normalized
  };
  mergeWikiDocs(normalized.docs);
  mergeWikiFolders(normalized.folders);
  return normalized;
}

async function loadWikiTreeChildren(layer, parentPath, options = {}) {
  const layerValue = wikiTreeLayer(layer);
  const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
  const key = wikiTreeCacheKey(layerValue, pathValue);
  const append = Boolean(options.append);
  const pageOffset = Math.max(0, Number(options.pageOffset || 0));
  const pageLimit = Math.max(1, Math.min(
    WIKI_TREE_NODE_PAGE_RENDER_LIMIT,
    Number(options.pageLimit || (append ? WIKI_TREE_NODE_PAGE_RENDER_LIMIT : WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT))
  ));
  if (!append && !options.force && state.wikiTreeChildrenByPath?.[key]?.loaded) {
    return state.wikiTreeChildrenByPath[key];
  }
  if (state.wikiTreeLoadingPaths?.[key]) {
    return state.wikiTreeChildrenByPath?.[key] || null;
  }
  state.wikiTreeLoadingPaths = { ...(state.wikiTreeLoadingPaths || {}), [key]: true };
  state.wikiTreeErrorByPath = { ...(state.wikiTreeErrorByPath || {}), [key]: '' };
  if (!options.skipRender) renderKnowledgeWorkbench();
  try {
    const payload = await window.appApi.wikiListTreeChildren({
      layer: layerValue,
      parentPath: pathValue,
      pageLimit,
      pageOffset,
      includeBody: false
    });
    delete state.wikiTreeLoadingPaths[key];
    const normalized = cacheWikiTreeChildren(layerValue, pathValue, payload, { append });
    return normalized;
  } catch (err) {
    delete state.wikiTreeLoadingPaths[key];
    state.wikiTreeErrorByPath = {
      ...(state.wikiTreeErrorByPath || {}),
      [key]: err.message || 'wiki_tree_load_failed'
    };
    throw err;
  } finally {
    if (!options.skipRender) renderKnowledgeWorkbench();
  }
}

async function reloadWikiTreePaths(layer, parentPaths = []) {
  const layerValue = wikiTreeLayer(layer);
  const paths = [...new Set((Array.isArray(parentPaths) ? parentPaths : [])
    .map((pathValue) => normalizeWikiTreeParentPath(layerValue, pathValue))
    .filter(Boolean))];
  await Promise.all(paths.map((pathValue) => {
    const cached = wikiTreeChildrenForPath(layerValue, pathValue);
    const pageLimit = Math.max(WIKI_TREE_INITIAL_PAGE_RENDER_LIMIT, wikiTreeLoadedDocCount(cached));
    return loadWikiTreeChildren(layerValue, pathValue, {
      force: true,
      skipRender: true,
      pageLimit
    });
  }));
}

async function refreshWikiStateAfterDocMove(oldPath, newPath, movedDoc = null, options = {}) {
  const targetPath = String(movedDoc?.path || newPath || '').trim();
  const layerValue = wikiPathLayer(targetPath || oldPath, options.layer || movedDoc?.layer || 'wiki');
  if (String(oldPath || '').trim() && String(oldPath || '').trim() !== targetPath) {
    removeWikiDocPathFromState(oldPath);
  }
  if (movedDoc?.path) {
    mergeWikiDocs([{ ...movedDoc, layer: movedDoc.layer || layerValue }]);
    cacheWikiDocDetail({ ...movedDoc, layer: movedDoc.layer || layerValue });
  }
  const refreshPaths = wikiTreeRefreshPathsForDocMove(oldPath, targetPath || newPath, layerValue);
  await reloadWikiTreePaths(layerValue, refreshPaths.length ? refreshPaths : [wikiTreeRootPath(layerValue)]);
  if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
    state.wikiCategoryFilter = 'all';
  }
  if (targetPath && (!state.wikiSelectedPath || String(state.wikiSelectedPath || '') === String(oldPath || ''))) {
    state.wikiSelectedPath = targetPath;
  }
  if (!wikiDocByPath(state.wikiSelectedPath)) {
    state.wikiSelectedPath = targetPath || state.wikiDocs[0]?.path || '';
  }
  await refreshSelectedWikiDocDetail();
  renderAdminVectorStatus();
}

async function refreshWikiStateAfterDocBulkMove(oldPaths = [], movedDocs = [], options = {}) {
  const moved = Array.isArray(movedDocs) ? movedDocs : [];
  const layerValue = wikiTreeLayer(options.layer || moved[0]?.layer || state.knowledgeTab);
  const previousPaths = Array.isArray(oldPaths) ? oldPaths.map((pathValue) => String(pathValue || '').trim()).filter(Boolean) : [];
  previousPaths.forEach((pathValue) => removeWikiDocPathFromState(pathValue));
  if (moved.length) {
    mergeWikiDocs(moved.map((row) => ({ ...row, layer: row.layer || layerValue })));
    moved.forEach((row) => cacheWikiDocDetail({ ...row, layer: row.layer || layerValue }));
  }
  const refreshPaths = new Set();
  previousPaths.forEach((pathValue, index) => {
    const nextPath = String(moved[index]?.path || '').trim();
    wikiTreeRefreshPathsForDocMove(pathValue, nextPath, layerValue)
      .forEach((parentPath) => refreshPaths.add(parentPath));
  });
  await reloadWikiTreePaths(layerValue, refreshPaths.size ? [...refreshPaths] : [wikiTreeRootPath(layerValue)]);
  if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
    state.wikiCategoryFilter = 'all';
  }
  if (moved[0]?.path) state.wikiSelectedPath = moved[0].path;
  if (!wikiDocByPath(state.wikiSelectedPath)) {
    state.wikiSelectedPath = moved[0]?.path || state.wikiDocs[0]?.path || '';
  }
  await refreshSelectedWikiDocDetail();
  renderAdminVectorStatus();
}

async function refreshWikiStateAfterDocBulkDelete(deletedPaths = [], options = {}) {
  const layerValue = wikiTreeLayer(options.layer || state.knowledgeTab);
  const previousPaths = Array.isArray(deletedPaths) ? deletedPaths.map((pathValue) => String(pathValue || '').trim()).filter(Boolean) : [];
  previousPaths.forEach((pathValue) => removeWikiDocPathFromState(pathValue));
  const refreshPaths = new Set();
  previousPaths.forEach((pathValue) => {
    wikiTreeAncestorPaths(wikiParentFolderPathForDoc(pathValue, layerValue), layerValue)
      .forEach((parentPath) => refreshPaths.add(parentPath));
  });
  await reloadWikiTreePaths(layerValue, refreshPaths.size ? [...refreshPaths] : [wikiTreeRootPath(layerValue)]);
  if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
    state.wikiCategoryFilter = 'all';
  }
  if (!wikiDocByPath(state.wikiSelectedPath)) {
    state.wikiSelectedPath = state.wikiDocs.find((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)?.path || '';
  }
  await refreshSelectedWikiDocDetail();
  renderAdminVectorStatus();
}

async function loadMoreWikiTreeDocs(layer, parentPath) {
  const layerValue = wikiTreeLayer(layer);
  const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
  const existing = wikiTreeChildrenForPath(layerValue, pathValue);
  if (!wikiTreeHasMoreDocs(existing) || isWikiTreePathLoading(layerValue, pathValue)) return;
  const nextOffset = wikiTreeNextPageOffset(existing);
  const snapshot = captureKnowledgeListScroll();
  try {
    await loadWikiTreeChildren(layerValue, pathValue, {
      append: true,
      pageOffset: nextOffset,
      skipRender: true
    });
  } catch (err) {
    showIngestNotice(`목록 추가 로드 실패: ${err.message}`, 'danger');
  } finally {
    renderKnowledgeWorkbench();
    restoreKnowledgeListScroll(snapshot);
  }
}

function knowledgeTreeLoadMoreSentinel(list) {
  if (!list || typeof list.querySelectorAll !== 'function' || typeof list.getBoundingClientRect !== 'function') return null;
  const bounds = list.getBoundingClientRect();
  return [...list.querySelectorAll('[data-wiki-tree-load-more]')].find((row) => {
    if (!row || typeof row.getBoundingClientRect !== 'function') return false;
    const rect = row.getBoundingClientRect();
    return rect.top <= bounds.bottom + 160 && rect.bottom >= bounds.top - 80;
  }) || null;
}

function knowledgeFilterLoadMoreSentinel(list) {
  if (!list || typeof list.querySelectorAll !== 'function' || typeof list.getBoundingClientRect !== 'function') return null;
  const bounds = list.getBoundingClientRect();
  return [...list.querySelectorAll('[data-wiki-filter-load-more]')].find((row) => {
    if (!row || typeof row.getBoundingClientRect !== 'function') return false;
    const rect = row.getBoundingClientRect();
    return rect.top <= bounds.bottom + 160 && rect.bottom >= bounds.top - 80;
  }) || null;
}

function handleKnowledgeTreeScroll(event) {
  const list = event?.target;
  if (!list?.classList?.contains('wiki-structure-list')) return;
  const sentinel = knowledgeTreeLoadMoreSentinel(list);
  if (sentinel) {
    const layer = sentinel.dataset.wikiTreeLayer || knowledgeListTabFromElement(list) || state.knowledgeTab;
    const parentPath = sentinel.dataset.wikiTreeLoadMore || wikiTreeRootPath(layer);
    void loadMoreWikiTreeDocs(layer, parentPath);
    return;
  }
  const filterSentinel = knowledgeFilterLoadMoreSentinel(list);
  if (!filterSentinel) return;
  const layer = filterSentinel.dataset.wikiFilterLoadMore || knowledgeListTabFromElement(list) || state.knowledgeTab;
  void loadMoreWikiFilterDocs(layer);
}

function wikiFilterModeActive(layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  if (layerValue === 'raw') return Boolean(String(state.wikiRawSearch || '').trim());
  return Boolean(
    String(state.wikiDocSearch || '').trim() ||
    String(state.wikiCategoryFilter || 'all') !== 'all' ||
    String(state.wikiSourceFilter || 'all') !== 'all' ||
    String(state.wikiSortMode || 'sidebar') !== 'sidebar' ||
    String(state.wikiTagFilter || '').trim()
  );
}

function wikiFilterSearchQuery(layer = 'wiki') {
  return String(wikiTreeLayer(layer) === 'raw' ? state.wikiRawSearch : state.wikiDocSearch || '').trim();
}

function wikiFilterCacheKey(layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  if (layerValue === 'raw') {
    return JSON.stringify({
      layer: layerValue,
      query: wikiFilterSearchQuery(layerValue)
    });
  }
  return JSON.stringify({
    layer: layerValue,
    query: wikiFilterSearchQuery(layerValue),
    searchScope: String(state.wikiSearchScope || 'all'),
    category: String(state.wikiCategoryFilter || 'all'),
    source: String(state.wikiSourceFilter || 'all'),
    sort: String(state.wikiSortMode || 'sidebar'),
    tag: String(state.wikiTagFilter || '')
  });
}

function wikiFilterCache(layer = 'wiki') {
  if (!wikiFilterModeActive(layer)) return null;
  const key = wikiFilterCacheKey(layer);
  return state.wikiFilterDocsByKey?.[key] || null;
}

function wikiFilterLoading(layer = 'wiki') {
  if (!wikiFilterModeActive(layer)) return false;
  return Boolean(state.wikiFilterLoadingByKey?.[wikiFilterCacheKey(layer)]);
}

function wikiFilterError(layer = 'wiki') {
  if (!wikiFilterModeActive(layer)) return '';
  return String(state.wikiFilterErrorByKey?.[wikiFilterCacheKey(layer)] || '');
}

function wikiRowsForLayer(layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  if (wikiFilterModeActive(layerValue)) {
    const cached = wikiFilterCache(layerValue);
    return Array.isArray(cached?.docs) ? cached.docs : [];
  }
  return wikiDocs().filter((row) => String(row.layer || '') === layerValue);
}

async function loadWikiFilterDocs(layer = 'wiki', options = {}) {
  const layerValue = wikiTreeLayer(layer);
  if (!wikiFilterModeActive(layerValue)) return [];
  const key = wikiFilterCacheKey(layerValue);
  const cached = state.wikiFilterDocsByKey?.[key];
  const append = Boolean(options.append && cached?.loaded);
  if (!append && !options.force && cached?.loaded) return cached.docs || [];
  if (state.wikiFilterLoadingByKey?.[key]) return cached?.docs || [];
  state.wikiFilterLoadingByKey = { ...(state.wikiFilterLoadingByKey || {}), [key]: true };
  state.wikiFilterErrorByKey = { ...(state.wikiFilterErrorByKey || {}), [key]: '' };
  if (!options.skipRender) renderKnowledgeWorkbench();
  try {
    const pageOffset = append
      ? Math.max(0, Number(cached?.nextPageOffset || 0))
      : Math.max(0, Number(options.pageOffset || 0));
    const pageLimit = WIKI_LIST_FILTER_PAGE_LIMIT;
    const rows = await window.appApi.wikiListDocs({
      layer: layerValue,
      status: 'active',
      query: wikiFilterSearchQuery(layerValue),
      searchScope: layerValue === 'wiki' ? state.wikiSearchScope : 'all',
      category: layerValue === 'wiki' ? state.wikiCategoryFilter : '',
      sourceFilter: layerValue === 'wiki' ? state.wikiSourceFilter : '',
      sortMode: layerValue === 'wiki' ? state.wikiSortMode : 'updated',
      tag: layerValue === 'wiki' ? state.wikiTagFilter : '',
      limit: pageLimit + 1,
      offset: pageOffset,
      includeBody: false
    });
    delete state.wikiFilterLoadingByKey[key];
    const fetched = Array.isArray(rows) ? rows : [];
    const pageDocs = fetched.slice(0, pageLimit);
    const docs = append ? mergeWikiRowsByPath(cached?.docs || [], pageDocs) : pageDocs;
    state.wikiFilterDocsByKey = {
      ...(state.wikiFilterDocsByKey || {}),
      [key]: {
        docs,
        loaded: true,
        hasMore: fetched.length > pageLimit,
        nextPageOffset: pageOffset + pageDocs.length
      }
    };
    mergeWikiDocs(pageDocs);
    return docs;
  } catch (err) {
    delete state.wikiFilterLoadingByKey[key];
    state.wikiFilterErrorByKey = {
      ...(state.wikiFilterErrorByKey || {}),
      [key]: err.message || 'wiki_filter_load_failed'
    };
    throw err;
  } finally {
    if (!options.skipRender) renderKnowledgeWorkbench();
  }
}

function ensureWikiFilterDocs(layer = 'wiki') {
  if (!wikiFilterModeActive(layer)) return;
  if (wikiFilterLoading(layer) || wikiFilterCache(layer)?.loaded) return;
  void loadWikiFilterDocs(layer, { skipRender: true })
    .then(() => renderKnowledgeWorkbench())
    .catch((err) => {
      showIngestNotice(`목록 검색 실패: ${err.message}`, 'danger');
      renderKnowledgeWorkbench();
    });
}

async function loadMoreWikiFilterDocs(layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  const cache = wikiFilterCache(layerValue);
  if (!cache?.hasMore || wikiFilterLoading(layerValue)) return;
  const snapshot = captureKnowledgeListScroll();
  try {
    await loadWikiFilterDocs(layerValue, { append: true, skipRender: true });
  } catch (err) {
    showIngestNotice(`紐⑸줉 異붽? 濡쒕뱶 ?ㅽ뙣: ${err.message}`, 'danger');
  } finally {
    renderKnowledgeWorkbench();
    restoreKnowledgeListScroll(snapshot);
  }
}

function wikiDocByPath(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue) return null;
  return wikiDocDetailCache()[pathValue] || wikiDocs().find((row) => String(row.path || '') === pathValue) || null;
}

async function loadWikiDocDetail(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue || typeof window.appApi?.wikiGetDoc !== 'function') return null;
  const detail = await window.appApi.wikiGetDoc({ path: pathValue });
  return cacheWikiDocDetail(detail);
}

async function refreshSelectedWikiDocDetail() {
  const selected = wikiDocByPath(state.wikiSelectedPath) || wikiDocs()[0];
  if (!selected?.path) return null;
  return loadWikiDocDetail(selected.path);
}

function firstWikiDocForTab(tab, rows = null) {
  if (Array.isArray(rows)) return rows[0] || null;
  if (tab === 'raw') return filteredWikiRawDocs()[0] || null;
  if (tab === 'wiki') return filteredWikiPages()[0] || null;
  return null;
}

function selectedWikiDocForTab(tab = state.knowledgeTab, rows = null) {
  const selected = wikiDocByPath(state.wikiSelectedPath);
  const visibleRows = Array.isArray(rows) ? rows : null;
  if (selected) {
    if (tab === 'raw' && (visibleRows || filteredWikiRawDocs()).some((row) => row.path === selected.path)) return selected;
    if (tab === 'wiki' && (visibleRows || filteredWikiPages()).some((row) => row.path === selected.path)) return selected;
  }
  const fallback = firstWikiDocForTab(tab, visibleRows);
  if (fallback) state.wikiSelectedPath = fallback.path;
  return fallback;
}

function activeMaterializedDocForRaw(rawPath) {
  const key = String(rawPath || '').trim();
  if (!key || !state.wikiMaterializedDocs || typeof state.wikiMaterializedDocs !== 'object') return null;
  return state.wikiMaterializedDocs[key] || null;
}

function activeMaterializeStreamForRaw(rawPath) {
  const key = String(rawPath || '').trim();
  if (!key || !state.wikiMaterializeStreamDrafts || typeof state.wikiMaterializeStreamDrafts !== 'object') return null;
  return state.wikiMaterializeStreamDrafts[key] || null;
}

function normalizeWikiChangeSetItem(item, index = 0) {
  const row = item && typeof item === 'object' ? item : {};
  const targetPath = String(row.targetPath || row.target_path || row.path || '').trim();
  return {
    ...row,
    itemId: String(row.itemId || row.item_id || row.id || `item-${index + 1}`),
    targetDocId: String(row.targetDocId || row.target_doc_id || row.docId || row.doc_id || ''),
    targetPath,
    changeType: String(row.changeType || row.change_type || (row.baseContentHash || row.base_content_hash ? 'update' : 'create')).trim() || 'update',
    baseContentHash: String(row.baseContentHash || row.base_content_hash || ''),
    baseRevision: Number(row.baseRevision || row.base_revision || row.base?.revision || row.baseSnapshot?.revision || row.base_snapshot?.revision || 0),
    basePath: String(row.basePath || row.base_path || row.base?.path || row.baseSnapshot?.path || row.base_snapshot?.path || targetPath),
    baseSnapshot: row.base || row.baseSnapshot || row.base_snapshot || null,
    baseBodyMarkdown: String(row.baseBodyMarkdown || row.base_body_markdown || row.base?.bodyMarkdown || row.base?.body_markdown || row.baseSnapshot?.bodyMarkdown || row.baseSnapshot?.body_markdown || row.base_snapshot?.bodyMarkdown || row.base_snapshot?.body_markdown || ''),
    title: String(row.title || targetPath || `Wiki ${index + 1}`),
    type: String(row.type || wikiTypeFromPath(targetPath)),
    category: String(row.category || row.type || wikiTypeFromPath(targetPath)),
    summary: String(row.summary || ''),
    tags: Array.isArray(row.tags) ? row.tags.filter(Boolean) : [],
    bodyMarkdown: String(row.bodyMarkdown || row.body_markdown || row.content || ''),
    claims: Array.isArray(row.claims) ? row.claims : [],
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    sourcePath: String(row.sourcePath || row.source_path || ''),
    sourceRevision: Number(row.sourceRevision || row.source_revision || 0),
    sourceHash: String(row.sourceHash || row.source_hash || '')
  };
}

function normalizeWikiChangeSet(value) {
  const candidate = value?.changeSet || value?.change_set || value;
  if (!candidate || typeof candidate !== 'object') return null;
  const rawItems = Array.isArray(candidate.items)
    ? candidate.items
    : Array.isArray(value?.documents)
      ? value.documents
      : [];
  const items = rawItems.map(normalizeWikiChangeSetItem).filter((item) => item.targetPath);
  const id = String(candidate.id || candidate.changeSetId || candidate.change_set_id || '');
  if (!items.length && !id) return null;
  const rawCoverage = candidate.coverage || value?.coverage || {};
  const coverageUnits = Array.isArray(rawCoverage?.units) ? rawCoverage.units.map((unit, index) => ({
    ...unit,
    unitId: String(unit?.unitId || unit?.unit_id || `source-unit-${index + 1}`),
    status: String(unit?.status || ''),
    text: String(unit?.text || ''),
    omissionReason: String(unit?.omissionReason || unit?.omission_reason || ''),
    omissionNote: String(unit?.omissionNote || unit?.omission_note || ''),
    coveredBy: Array.isArray(unit?.coveredBy || unit?.covered_by) ? (unit.coveredBy || unit.covered_by) : []
  })) : [];
  const coverage = {
    ...(rawCoverage && typeof rawCoverage === 'object' ? rawCoverage : {}),
    version: Number(rawCoverage?.version || 0),
    status: String(rawCoverage?.status || ''),
    sourceUnitCount: Number(rawCoverage?.sourceUnitCount || rawCoverage?.source_unit_count || coverageUnits.length || 0),
    coveredCount: Number(rawCoverage?.coveredCount || rawCoverage?.covered_count || coverageUnits.filter((unit) => unit.status === 'covered').length || 0),
    omittedCount: Number(rawCoverage?.omittedCount || rawCoverage?.omitted_count || coverageUnits.filter((unit) => unit.status === 'omitted').length || 0),
    missingCount: Number(rawCoverage?.missingCount || rawCoverage?.missing_count || coverageUnits.filter((unit) => unit.status === 'missing').length || 0),
    coveragePercent: Number(rawCoverage?.coveragePercent ?? rawCoverage?.coverage_percent ?? 0),
    units: coverageUnits
  };
  return {
    ...candidate,
    id,
    status: String(candidate.status || 'draft'),
    summary: String(candidate.summary || value?.summary || ''),
    sourcePath: String(candidate.sourcePath || candidate.source_path || items[0]?.sourcePath || ''),
    createdAt: candidate.createdAt || candidate.created_at || '',
    coverage,
    items
  };
}

function rememberWikiChangeSet(changeSet) {
  const normalized = normalizeWikiChangeSet(changeSet);
  if (!normalized) return null;
  const rows = Array.isArray(state.wikiChangeSets) ? state.wikiChangeSets : [];
  state.wikiChangeSets = [normalized, ...rows.filter((row) => String(row?.id || '') !== String(normalized.id || ''))].slice(0, 50);
  if (!isSingleMaterializeChangeSet(normalized)) {
    state.wikiChangeSetIncludedById = ensureWikiChangeSetSelections(state.wikiChangeSetIncludedById, normalized);
  }
  return normalized;
}

async function hydrateWikiChangeSetCurrentDocs(changeSet, options = {}) {
  const normalized = normalizeWikiChangeSet(changeSet);
  if (!normalized || typeof window.appApi?.wikiGetDoc !== 'function') return;
  const paths = [...new Set(normalized.items.map((item) => item.targetPath).filter(Boolean))];
  const rows = await Promise.all(paths.map(async (targetPath) => {
    const cached = options.force ? null : wikiDocByPath(targetPath);
    if (cached?.body_markdown != null || cached?.bodyMarkdown != null) return [targetPath, cached];
    try {
      return [targetPath, await window.appApi.wikiGetDoc({ path: targetPath })];
    } catch {
      return [targetPath, null];
    }
  }));
  state.wikiChangeSetCurrentDocs = {
    ...(state.wikiChangeSetCurrentDocs || {}),
    ...Object.fromEntries(rows)
  };
}

async function refreshWikiChangeSets() {
  if (typeof window.appApi?.wikiListChangeSets !== 'function') return [];
  try {
    const out = await window.appApi.wikiListChangeSets({ limit: 50 });
    const rows = Array.isArray(out) ? out : Array.isArray(out?.changeSets) ? out.changeSets : Array.isArray(out?.change_sets) ? out.change_sets : [];
    const refreshed = rows.map(normalizeWikiChangeSet).filter((row) => row && ['draft', 'draft_ready', 'conflict', 'pending'].includes(String(row.status || 'draft').toLowerCase()));
    const refreshedIds = new Set(refreshed.map((row) => String(row.id || '')));
    const localConflicts = (state.wikiChangeSets || []).filter((row) => String(row?.status || '').toLowerCase() === 'conflict' && !refreshedIds.has(String(row?.id || '')));
    state.wikiChangeSets = [...refreshed, ...localConflicts].slice(0, 50);
    state.wikiChangeSets.forEach(rememberWikiChangeSet);
    return state.wikiChangeSets;
  } catch {
    return [];
  }
}

function resetToRawSourceDetail(rawPath) {
  const path = String(rawPath || '').trim();
  state.knowledgeTab = 'raw';
  if (path) state.wikiSelectedPath = path;
  state.wikiEditorMode = 'view';
  state.wikiEditingPath = '';
  state.wikiCreateDraft = null;
  if (path && state.wikiMaterializedDocs && typeof state.wikiMaterializedDocs === 'object') {
    delete state.wikiMaterializedDocs[path];
  }
  if (path && state.wikiMaterializeStreamDrafts && typeof state.wikiMaterializeStreamDrafts === 'object') {
    delete state.wikiMaterializeStreamDrafts[path];
  }
  if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
}

function slugifyClient(text, fallback = 'source') {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || fallback;
}

function wikiDirectCreateDraftFromSource(raw) {
  const linkedPath = String(Array.isArray(raw?.linked_wiki_paths) ? raw.linked_wiki_paths.find(Boolean) || '' : '').trim();
  const linkedWiki = linkedPath ? wikiDocByPath(linkedPath) : null;
  const explicitTitle = String(raw?.title || '').trim();
  const title = explicitTitle || String(linkedWiki?.title || wikiSourceDisplayTitle(raw) || 'Source Wiki');
  const slug = slugifyClient(title || raw?.path || 'source');
  const rawPath = String(raw?.path || '').trim();
  const body = String(raw?.body_markdown || raw?.bodyMarkdown || '').trim();
  return {
    layer: 'wiki',
    type: linkedWiki?.type || 'source_summary',
    category: linkedWiki?.category || 'source_summary',
    sort_order: linkedWiki?.sort_order || nextWikiSortOrderForCategory('source_summary'),
    path: linkedPath || `wiki/sources/${slug}.md`,
    title,
    summary: String(raw?.summary || title || '').trim(),
    tags: Array.isArray(raw?.tags) ? raw.tags : [],
    body_markdown: [
      `# ${title}`,
      '',
      rawPath ? `Source: [[${rawPath}|${title}]]` : '',
      '',
      body
    ].filter((part) => String(part || '').trim()).join('\n'),
    revision: 1
  };
}

const WIKI_SOURCE_FILE_EXTENSION_RE = /\.(?:md|markdown|txt|pdf|docx?|html?|csv|json|ya?ml|xlsx?|pptx?|hwp|hwpx)$/i;

function wikiPathLeaf(value) {
  const raw = String(value || '').trim().replace(/\\/g, '/').split(/[?#]/)[0];
  const leaf = raw.split('/').filter(Boolean).pop() || raw;
  try {
    return decodeURIComponent(leaf);
  } catch {
    return leaf;
  }
}

function wikiSourceTitleComparable(value) {
  return wikiPathLeaf(value)
    .replace(WIKI_SOURCE_FILE_EXTENSION_RE, '')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function wikiRawTitleLooksLikeFileName(row) {
  return wikiTitleLooksLikeFileName(row, row?.title);
}

function wikiTitleLooksLikeFileName(row, value) {
  const title = String(value || '').trim();
  if (!title) return false;
  const titleLeaf = wikiPathLeaf(title);
  if (WIKI_SOURCE_FILE_EXTENSION_RE.test(titleLeaf)) return true;
  if (/[\\/]/.test(title)) return true;
  const titleComparable = wikiSourceTitleComparable(title);
  const sourceComparable = wikiSourceTitleComparable(row?.source_uri || row?.path || '');
  return Boolean(titleComparable && sourceComparable && titleComparable === sourceComparable);
}

function wikiPageDisplayTitle(row) {
  const title = String(row?.title || '').trim();
  if (title) return title;
  const headingMatch = String(row?.body_markdown || '').match(/^#{1,3}\s+(.+)$/m);
  const headingTitle = headingMatch ? headingMatch[1].trim() : '';
  const summaryTitle = String(row?.summary || '').trim();
  const firstBodyLine = String(row?.body_markdown || row?.body_text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').trim())
    .find(Boolean) || '';
  for (const candidate of [headingTitle, summaryTitle, firstBodyLine]) {
    if (candidate && !wikiTitleLooksLikeFileName(row, candidate)) {
      return wikiMarkdownPreview({ summary: candidate }, 96);
    }
  }
  return '제목 없음';
}

function wikiSourceDisplayTitle(row) {
  const title = String(row?.title || '').trim();
  if (title) return title;
  const headingMatch = String(row?.body_markdown || '').match(/^#{1,3}\s+(.+)$/m);
  const headingTitle = headingMatch ? headingMatch[1].trim() : '';
  const summaryTitle = String(row?.summary || '').trim();
  const firstBodyLine = String(row?.body_markdown || row?.body_text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+/, '').trim())
    .find(Boolean) || '';
  for (const candidate of [headingTitle, summaryTitle, firstBodyLine]) {
    if (candidate && !wikiRawTitleLooksLikeFileName({ ...(row || {}), title: candidate })) {
      return wikiMarkdownPreview({ summary: candidate }, 96);
    }
  }
  return '원본';
}

function wikiTreeLeafTitle(row) {
  const title = String(row?.title || '').trim();
  if (title) return title;
  const leaf = wikiPathLeaf(row?.path || '').replace(WIKI_SOURCE_FILE_EXTENSION_RE, '').trim();
  if (!leaf) return row?.layer === 'raw' ? '원본' : '제목 없음';
  try {
    return decodeURIComponent(leaf);
  } catch {
    return leaf;
  }
}

function wikiMarkdownPreview(row, max = 260) {
  const text = String(row?.summary || row?.body_text || row?.body_markdown || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function wikiExtractLinks(markdown) {
  const rows = [];
  const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let match;
  while ((match = re.exec(String(markdown || '')))) {
    rows.push({ target: String(match[1] || '').trim(), label: String(match[2] || match[1] || '').trim() });
  }
  return rows.filter((row) => row.target);
}

function wikiDocSourceLinks(doc) {
  const rows = Array.isArray(doc?.source_links) && doc.source_links.length
    ? doc.source_links
    : Array.isArray(doc?.linked_raw_paths)
      ? doc.linked_raw_paths.map((rawPath) => ({ raw_path: rawPath }))
      : [];
  return rows
    .map((row) => {
      const rawPath = String(row.raw_path || row.source_path || row.path || '').trim();
      const raw = wikiDocByPath(rawPath);
      return {
        ...row,
        raw_path: rawPath,
        title: wikiSourceDisplayTitle(raw || { path: rawPath, title: rawPath }),
        raw
      };
    })
    .filter((row) => row.raw_path);
}

function wikiDocOutlinks(doc) {
  return Array.isArray(doc?.links) && doc.links.length
    ? doc.links.map((link) => ({
        target: link.target_path || link.target || '',
        label: link.link_text || link.label || link.target_path || link.target || ''
      })).filter((link) => link.target)
    : wikiExtractLinks(doc?.body_markdown || '');
}

function wikiDocBacklinks(doc) {
  if (Array.isArray(doc?.backlinks) && doc.backlinks.length) {
    return doc.backlinks.map((link) => ({
      path: link.from_path || link.path || link.from_doc_id || '',
      title: link.from_title || link.title || link.from_path || link.path || link.from_doc_id || ''
    })).filter((row) => row.path);
  }
  return wikiDocs().filter((row) =>
    row.path !== doc?.path && wikiExtractLinks(row.body_markdown || '').some((link) => link.target === doc?.path)
  ).map((row) => ({ path: row.path, title: row.title || row.path }));
}

function renderWikiInlineTags(tags, options = {}) {
  const values = Array.isArray(tags) ? tags.filter(Boolean) : [];
  if (!values.length) return '<span class="empty-note compact">태그 없음</span>';
  return values.map((tag) => {
    const text = String(tag || '').trim();
    return options.clickable
      ? `<button type="button" class="pill subtle wiki-tag-button" data-wiki-filter-tag="${escAttr(text)}">#${esc(text)}</button>`
      : `<span class="pill subtle">#${esc(text)}</span>`;
  }).join('');
}

function wikiTreePathParts(row) {
  const pathValue = String(row?.path || '').trim();
  if (!pathValue) return [];
  const normalized = pathValue.startsWith('wiki/') || pathValue.startsWith('raw/')
    ? pathValue
    : `${row?.layer === 'raw' ? 'raw' : 'wiki'}/${pathValue}`;
  return normalized
    .replace(/\.md$/i, '')
    .split('/')
    .map((part) => part.trim())
    .filter(Boolean);
}

function createWikiTreeNode(name, parts = []) {
  return {
    name,
    parts,
    children: new Map(),
    pages: []
  };
}

function wikiTreeNodeKey(parts) {
  return (Array.isArray(parts) ? parts : []).join('/');
}

function wikiTreeNodeExpanded(parts, context = {}) {
  const key = wikiTreeNodeKey(parts);
  if (!key) return true;
  if (state.wikiTreeCollapsedPaths && Object.prototype.hasOwnProperty.call(state.wikiTreeCollapsedPaths, key)) {
    return state.wikiTreeCollapsedPaths[key] !== true;
  }
  return !(context.largeTree && parts.length > 1);
}

function wikiFolderDescendantDocCount(folderPath) {
  const prefix = `${String(folderPath || '').replace(/\/+$/g, '')}/`;
  return wikiDocs().filter((row) => String(row.path || '').startsWith(prefix)).length;
}

function buildWikiTree(rows, layer = 'wiki') {
  const root = createWikiTreeNode('root', []);
  const layerPrefix = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  for (const folder of wikiFolders(layerPrefix)) {
    const parts = String(folder.path || '').split('/').filter(Boolean);
    if (!parts.length || parts[0] !== layerPrefix) continue;
    let node = root;
    for (const part of parts) {
      if (!node.children.has(part)) {
        node.children.set(part, createWikiTreeNode(part, [...node.parts, part]));
      }
      node = node.children.get(part);
      node.folder = folder;
    }
  }
  for (const row of Array.isArray(rows) ? rows : []) {
    const parts = wikiTreePathParts(row);
    const leafName = parts.pop() || row.title || row.path || 'wiki';
    let node = root;
    for (const part of parts) {
      if (!node.children.has(part)) {
        node.children.set(part, createWikiTreeNode(part, [...node.parts, part]));
      }
      node = node.children.get(part);
    }
    node.pages.push({ ...row, treeLeafName: leafName });
  }
  return root;
}

function wikiTreeCountCache(context) {
  if (!context.countCache || typeof context.countCache.get !== 'function') {
    context.countCache = new Map();
  }
  return context.countCache;
}

function wikiTreePageCount(node, context = {}) {
  if (!node) return 0;
  const key = wikiTreeNodeKey(node.parts);
  const cache = wikiTreeCountCache(context);
  if (cache.has(key)) return cache.get(key);
  let count = Array.isArray(node.pages) ? node.pages.length : 0;
  for (const child of node.children.values()) {
    count += wikiTreePageCount(child, context);
  }
  cache.set(key, count);
  return count;
}

function createWikiTreeRenderContext(rows, layer) {
  const list = Array.isArray(rows) ? rows : [];
  return {
    layer: String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki',
    listLength: list.length,
    largeTree: list.length > WIKI_TREE_LARGE_LIST_THRESHOLD,
    filterActive: false,
    countCache: new Map(),
    tree: buildWikiTree(list, layer)
  };
}

function attachmentPromptAttr(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function safeAttachedFileContent(value) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<\/attached_file>/gi, '<\\/attached_file>');
}

function formatTextAttachmentForPrompt(attachment) {
  const text = safeAttachedFileContent(attachment?.text);
  if (!text.trim()) return '';
  const attrs = [
    `name="${attachmentPromptAttr(attachment?.name || 'attachment.txt')}"`,
    `mime="${attachmentPromptAttr(attachment?.mime || 'text/plain')}"`,
    `size="${Number(attachment?.size || 0)}"`,
    `chars="${Number(attachment?.textLength || text.length)}"`
  ].join(' ');
  return `<attached_file ${attrs}>\n${text}\n</attached_file>`;
}

function buildPromptWithTextAttachments(prompt, attachments = []) {
  const base = String(prompt || '').trim();
  const blocks = (Array.isArray(attachments) ? attachments : [])
    .filter((attachment) => String(attachment?.kind || '') === 'text')
    .map(formatTextAttachmentForPrompt)
    .filter(Boolean);
  if (!blocks.length) return base;
  return [base, ...blocks].filter(Boolean).join('\n\n');
}

async function prepareChatTextAttachment(file) {
  const name = String(file?.name || 'attachment.txt');
  const mime = normalizeChatTextMime(file?.type, name);
  if (!mime) {
    throw new Error(`${name}: 텍스트 기반 파일만 첨부할 수 있습니다.`);
  }
  if (Number(file?.size || 0) > CHAT_TEXT_MAX_SOURCE_BYTES) {
    throw new Error(`${name}: ${CHAT_TEXT_MAX_SOURCE_BYTES / BYTES_PER_MB}MB 이하 텍스트 파일만 첨부할 수 있습니다.`);
  }
  const buffer = await readFileAsArrayBuffer(file);
  if (isProbablyBinaryBuffer(buffer)) {
    throw new Error(`${name}: 바이너리 파일은 첨부할 수 없습니다.`);
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer).replace(/^\uFEFF/, '');
  if (!text.trim()) {
    throw new Error(`${name}: 비어 있는 텍스트 파일은 첨부할 수 없습니다.`);
  }
  return {
    kind: 'text',
    name,
    mime,
    size: Number(file?.size || buffer.byteLength || 0),
    textLength: text.length,
    preview: text.slice(0, CHAT_TEXT_PREVIEW_MAX_CHARS),
    text
  };
}

function compareWikiTreePages(a, b) {
  const orderCompare = wikiSortOrder(a) - wikiSortOrder(b);
  if (orderCompare) return orderCompare;
  return String(a.title || a.path || '').localeCompare(String(b.title || b.path || ''), 'ko');
}

function wikiDocFolderPath(doc) {
  const parts = String(doc?.path || '').split('/').filter(Boolean);
  if (parts.length <= 1) return doc?.layer === 'raw' ? 'raw' : 'wiki';
  parts.pop();
  return parts.join('/');
}

function wikiDocFileName(doc) {
  const parts = String(doc?.path || '').split('/').filter(Boolean);
  return parts[parts.length - 1] || `${slugifyClient(doc?.title || 'page')}.md`;
}

function wikiFolderParentPath(folderPath, layer = 'wiki') {
  const layerValue = wikiTreeLayer(layer);
  const parts = String(folderPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
  if (!parts.length) return layerValue;
  if (parts[0] !== layerValue) parts.unshift(layerValue);
  parts.pop();
  return parts.join('/') || layerValue;
}

function canMoveWikiDoc(doc) {
  return Boolean(doc?.path) && doc?.layer !== 'system' && !isGeneratedWikiPath(doc.path) && doc.path !== 'schema.md';
}

function wikiMoveSelectionSet() {
  return new Set(Array.isArray(state.wikiMoveSelectedPaths) ? state.wikiMoveSelectedPaths : []);
}

function isWikiMoveDocSelected(pathValue) {
  return wikiMoveSelectionSet().has(String(pathValue || '').trim());
}

function setWikiMoveDocSelected(pathValue, selected) {
  const pathKey = String(pathValue || '').trim();
  if (!pathKey) return;
  const selectedSet = wikiMoveSelectionSet();
  if (selected) selectedSet.add(pathKey);
  else selectedSet.delete(pathKey);
  state.wikiMoveSelectedPaths = [...selectedSet];
}

function selectedWikiMoveDocs(layer = state.knowledgeTab) {
  const layerValue = wikiTreeLayer(layer);
  const selectedSet = wikiMoveSelectionSet();
  return wikiDocs()
    .filter((row) => selectedSet.has(String(row.path || '')))
    .filter((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)
    .filter(canMoveWikiDoc);
}

function selectedWikiDeleteDocs(layer = state.knowledgeTab) {
  const layerValue = wikiTreeLayer(layer);
  if (layerValue !== 'wiki') return [];
  const selectedSet = wikiMoveSelectionSet();
  return wikiDocs()
    .filter((row) => selectedSet.has(String(row.path || '')))
    .filter((row) => wikiPathLayer(row.path, row.layer || layerValue) === layerValue)
    .filter(canDeleteWikiDoc);
}

function clearWikiMoveSelection(layer = '') {
  const layerValue = String(layer || '').trim();
  if (!layerValue) {
    state.wikiMoveSelectedPaths = [];
    return;
  }
  state.wikiMoveSelectedPaths = [...wikiMoveSelectionSet()]
    .filter((pathValue) => wikiPathLayer(pathValue, layerValue) !== wikiTreeLayer(layerValue));
}

function openWikiFolderDraft(mode, options = {}) {
  const layer = String(options.layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  const pathValue = String(options.path || '').trim();
  const parentPath = String(options.parentPath || '').trim() || layer;
  state.wikiFolderDraft = {
    mode: mode === 'rename' ? 'rename' : 'create',
    layer,
    parentPath,
    path: pathValue,
    name: String(options.name || '').trim()
  };
}

function wikiDirectSourceProvenance(raw, draft) {
  const rawPath = String(raw?.path || '').trim();
  const sourceRevision = Number(raw?.source_revision || raw?.sourceRevision || 1);
  const sourceHash = String(raw?.content_hash || raw?.contentHash || '');
  const rawBody = String(raw?.body_markdown || raw?.bodyMarkdown || '');
  const quote = rawBody.slice(0, 280);
  const claimId = `claim-${slugifyClient(rawPath || draft?.title || 'source')}-summary`;
  const claimText = String(raw?.summary || draft?.summary || draft?.title || 'Source summary').trim();
  return {
    claims: [{ claimId, text: claimText, type: 'summary', confidence: 1, status: 'active' }],
    evidence: [{
      claimId,
      evidenceId: `evidence-${slugifyClient(rawPath || draft?.title || 'source')}-${sourceRevision}`,
      sourcePath: rawPath,
      sourceRevision,
      sourceHash,
      locator: 'body',
      quoteOffset: 0,
      quoteLength: quote.length,
      quote,
      confidence: 1
    }],
    sourceLinks: [{ sourcePath: rawPath, sourceRevision, sourceHash, linkType: 'source' }]
  };
}

function openWikiFolderMoveDraft(options = {}) {
  const layer = wikiTreeLayer(options.layer || (String(options.path || '').startsWith('raw') ? 'raw' : 'wiki'));
  const pathValue = normalizeWikiTreeParentPath(layer, options.path || layer);
  state.wikiFolderMoveDraft = {
    layer,
    path: pathValue,
    targetParentPath: wikiFolderParentPath(pathValue, layer)
  };
}

function activeWikiFolderDraft(layer) {
  const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
  if (!draft) return null;
  const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  return draft.layer === layerValue ? draft : null;
}

function activeWikiFolderMoveDraft(layer) {
  const draft = state.wikiFolderMoveDraft && typeof state.wikiFolderMoveDraft === 'object' ? state.wikiFolderMoveDraft : null;
  if (!draft) return null;
  const layerValue = wikiTreeLayer(layer);
  return draft.layer === layerValue ? draft : null;
}

function wikiFolderDraftTargetPath(draft) {
  if (!draft) return '';
  const slug = slugifyClient(draft.name || 'folder', 'folder');
  const parent = String(draft.parentPath || draft.layer || 'wiki').replace(/\/+$/g, '') || draft.layer || 'wiki';
  return `${parent}/${slug}`;
}

function wikiFolderMoveTargetPath(draft) {
  if (!draft) return '';
  const targetParent = String(draft.targetParentPath || draft.layer || 'wiki').replace(/\/+$/g, '') || draft.layer || 'wiki';
  const name = String(draft.path || '').split('/').filter(Boolean).pop() || 'folder';
  return `${targetParent}/${name}`;
}

function rewriteWikiPathPrefix(value, oldPrefix, nextPrefix) {
  const text = String(value || '').trim();
  const oldText = String(oldPrefix || '').replace(/\/+$/g, '');
  const nextText = String(nextPrefix || '').replace(/\/+$/g, '');
  if (!text || !oldText || !nextText) return text;
  if (text === oldText) return nextText;
  if (text.startsWith(`${oldText}/`)) return `${nextText}${text.slice(oldText.length)}`;
  return text;
}

function rewriteWikiTreeCollapsedPathPrefix(oldPrefix, nextPrefix) {
  const nextState: Record<string, any> = {};
  Object.entries(state.wikiTreeCollapsedPaths || {}).forEach(([pathValue, collapsed]) => {
    const rewritten = rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix);
    if (rewritten) nextState[rewritten] = collapsed;
  });
  state.wikiTreeCollapsedPaths = nextState;
}

function removeWikiTreeCollapsedPathPrefix(pathPrefix) {
  const prefix = String(pathPrefix || '').replace(/\/+$/g, '');
  if (!prefix) return;
  state.wikiTreeCollapsedPaths = Object.fromEntries(
    Object.entries(state.wikiTreeCollapsedPaths || {})
      .filter(([pathValue]) => pathValue !== prefix && !pathValue.startsWith(`${prefix}/`))
  );
}

function rewriteWikiClientPathState(oldPrefix, nextPrefix) {
  rewriteWikiTreeCollapsedPathPrefix(oldPrefix, nextPrefix);
  state.wikiSelectedPath = rewriteWikiPathPrefix(state.wikiSelectedPath, oldPrefix, nextPrefix);
  state.wikiEditingPath = rewriteWikiPathPrefix(state.wikiEditingPath, oldPrefix, nextPrefix);
  state.wikiMaterializingPath = rewriteWikiPathPrefix(state.wikiMaterializingPath, oldPrefix, nextPrefix);
  state.wikiMoveSelectedPaths = (Array.isArray(state.wikiMoveSelectedPaths) ? state.wikiMoveSelectedPaths : [])
    .map((pathValue) => rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix));
  state.wikiBulkMoveTargetByLayer = Object.fromEntries(
    Object.entries(state.wikiBulkMoveTargetByLayer || {})
      .map(([layer, pathValue]) => [layer, rewriteWikiPathPrefix(pathValue, oldPrefix, nextPrefix)])
  );
}

function removeWikiClientPathState(pathPrefix) {
  const prefix = String(pathPrefix || '').replace(/\/+$/g, '');
  if (!prefix) return;
  removeWikiTreeCollapsedPathPrefix(prefix);
  const isWithin = (pathValue) => {
    const value = String(pathValue || '').trim();
    return value === prefix || value.startsWith(`${prefix}/`);
  };
  if (isWithin(state.wikiSelectedPath)) state.wikiSelectedPath = '';
  if (isWithin(state.wikiEditingPath)) state.wikiEditingPath = '';
  if (isWithin(state.wikiMaterializingPath)) state.wikiMaterializingPath = '';
  state.wikiMoveSelectedPaths = (Array.isArray(state.wikiMoveSelectedPaths) ? state.wikiMoveSelectedPaths : [])
    .filter((pathValue) => !isWithin(pathValue));
}

function focusInputById(id, options = {}) {
  const input = document.getElementById(id);
  if (!input || typeof input.focus !== 'function') return;
  try {
    input.focus({ preventScroll: true });
  } catch {
    input.focus();
  }
  if (typeof input.setSelectionRange === 'function') {
    const fallback = String(input.value || '').length;
    const start = Number.isFinite(Number(options.start)) ? Number(options.start) : fallback;
    const end = Number.isFinite(Number(options.end)) ? Number(options.end) : start;
    input.setSelectionRange(Math.max(0, start), Math.max(0, end));
  }
}

function restoreInputFocusAfterRender(id, options = {}) {
  window.requestAnimationFrame(() => {
    focusInputById(id, options);
    window.requestAnimationFrame(() => focusInputById(id, options));
  });
}

function knowledgeListTabFromElement(el) {
  if (!el || typeof el.closest !== 'function') return '';
  if (el.closest('.wiki-source-stack')) return 'raw';
  if (el.closest('.wiki-navigator-stack')) return 'wiki';
  return '';
}

function captureKnowledgeListScroll() {
  const el = document.querySelector('#knowledgeSidebar .wiki-structure-list');
  if (!el) return null;
  return {
    tab: knowledgeListTabFromElement(el),
    scrollTop: Number(el.scrollTop || 0)
  };
}

function restoreKnowledgeListScroll(snapshot) {
  if (!snapshot || snapshot.tab !== String(state.knowledgeTab || '')) return;
  const restore = () => {
    const el = document.querySelector('#knowledgeSidebar .wiki-structure-list');
    if (!el || knowledgeListTabFromElement(el) !== snapshot.tab) return;
    restoreScrollablePosition(el, snapshot.scrollTop);
  };
  window.requestAnimationFrame(() => {
    restore();
    window.requestAnimationFrame(restore);
  });
}

function focusWikiFolderDraftName() {
  const focus = () => {
    const input = document.getElementById('wikiFolderDraftName');
    focusInputById('wikiFolderDraftName', { start: input?.value?.length, end: input?.value?.length });
  };
  focus();
  window.requestAnimationFrame(() => {
    focus();
  });
}

function renderWikiFolderDraftPanel(layer) {
  const draft = activeWikiFolderDraft(layer);
  if (!draft) return '';
  const mode = draft.mode === 'rename' ? 'rename' : 'create';
  const targetPath = wikiFolderDraftTargetPath(draft);
  return `
    <section class="knowledge-rail-panel wiki-folder-draft-panel" data-wiki-folder-draft-panel>
      <div class="panel-head compact knowledge-section-head">
        <div>
          <p class="eyebrow">${mode === 'rename' ? 'RENAME FOLDER' : 'NEW FOLDER'}</p>
          <h3>${esc(mode === 'rename' ? '폴더 이름 변경' : '폴더 추가')}</h3>
        </div>
      </div>
      <div class="wiki-folder-draft-grid">
        <label class="field" for="wikiFolderDraftName">
          <span>폴더 이름</span>
          <input id="wikiFolderDraftName" type="text" value="${escAttr(draft.name || '')}" placeholder="폴더 이름" autocomplete="off" data-wiki-folder-draft-name autofocus />
        </label>
        <label class="field" for="wikiFolderDraftTargetPath">
          <span>대상 path</span>
          <input id="wikiFolderDraftTargetPath" value="${escAttr(targetPath)}" readonly />
        </label>
      </div>
      <div class="toolbar wrap wiki-folder-draft-actions">
        <button type="button" data-wiki-folder-draft-save="1">${mode === 'rename' ? '이름 변경' : '추가'}</button>
        <button type="button" class="secondary" data-wiki-folder-draft-cancel="1">취소</button>
      </div>
    </section>
  `;
}

function renderWikiFolderMoveOptions(layer, movingPath, selectedPath = '') {
  const layerValue = wikiTreeLayer(layer);
  const currentPath = String(movingPath || '').replace(/\/+$/g, '');
  const selected = String(selectedPath || wikiFolderParentPath(currentPath, layerValue)).trim() || layerValue;
  const folders = [
    { path: layerValue, name: layerValue === 'raw' ? 'Raw root' : 'Wiki root' },
    ...wikiFolders(layerValue)
      .filter((row) => String(row.path || '').startsWith(`${layerValue}/`))
      .filter((row) => {
        const folderPath = String(row.path || '').replace(/\/+$/g, '');
        return folderPath && folderPath !== currentPath && !folderPath.startsWith(`${currentPath}/`);
      })
      .sort((a, b) => String(a.path || '').localeCompare(String(b.path || ''), 'ko'))
  ];
  return folders.map((row) => {
    const value = String(row.path || '').trim();
    const label = value === layerValue ? row.name : value;
    return `<option value="${escAttr(value)}" ${selected === value ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('');
}

function renderWikiFolderMovePanel(layer) {
  const draft = activeWikiFolderMoveDraft(layer);
  if (!draft) return '';
  const targetPath = wikiFolderMoveTargetPath(draft);
  const samePath = targetPath === draft.path;
  return `
    <section class="knowledge-rail-panel wiki-folder-move-panel" data-wiki-folder-move-panel>
      <div class="panel-head compact knowledge-section-head">
        <div>
          <p class="eyebrow">MOVE FOLDER</p>
          <h3>폴더 이동</h3>
        </div>
      </div>
      <label class="field">
        <span>이동할 폴더</span>
        <input value="${escAttr(draft.path)}" readonly />
      </label>
      <label class="field">
        <span>대상 부모 폴더</span>
        <select data-wiki-folder-move-target="${escAttr(draft.layer)}">
          ${renderWikiFolderMoveOptions(draft.layer, draft.path, draft.targetParentPath)}
        </select>
      </label>
      <div class="wiki-move-preview ${samePath ? 'muted' : ''}">
        <span>Preview</span>
        <code>${esc(targetPath)}</code>
      </div>
      <div class="toolbar wrap wiki-folder-draft-actions">
        <button type="button" data-wiki-folder-move-save="1" ${samePath ? 'disabled' : ''}>이동</button>
        <button type="button" class="secondary" data-wiki-folder-move-cancel="1">취소</button>
      </div>
    </section>
  `;
}

function renderWikiFolderOptions(layer, selectedPath = '') {
  const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  const folders = wikiFolders(layerValue)
    .filter((row) => String(row.path || '').startsWith(`${layerValue}/`))
    .sort((a, b) => String(a.path || '').localeCompare(String(b.path || ''), 'ko'));
  const rootLabel = layerValue === 'raw' ? 'Sources root' : 'Wiki root';
  const rootValue = layerValue;
  return [
    `<option value="${escAttr(rootValue)}" ${selectedPath === rootValue ? 'selected' : ''}>${esc(rootLabel)}</option>`,
    ...folders.map((row) => `<option value="${escAttr(row.path)}" ${selectedPath === row.path ? 'selected' : ''}>${esc(row.path)}</option>`)
  ].join('');
}

function renderWikiMoveControl(doc) {
  if (!canMoveWikiDoc(doc)) return '';
  const layer = doc.layer === 'raw' ? 'raw' : 'wiki';
  return `
    <select class="wiki-folder-move-select" data-wiki-move-doc-folder="${escAttr(doc.path)}" aria-label="폴더로 이동">
      ${renderWikiFolderOptions(layer, wikiDocFolderPath(doc))}
    </select>
  `;
}

function renderWikiBulkMoveBar(layer) {
  const layerValue = wikiTreeLayer(layer);
  const selectedDocs = selectedWikiMoveDocs(layerValue);
  const deleteDocs = selectedWikiDeleteDocs(layerValue);
  const count = selectedDocs.length;
  const target = String(state.wikiBulkMoveTargetByLayer?.[layerValue] || layerValue);
  const disabled = count === 0;
  const deleteDisabled = deleteDocs.length === 0;
  const deleteButton = layerValue === 'wiki'
    ? `<button type="button" class="danger" data-wiki-bulk-delete="${escAttr(layerValue)}" ${deleteDisabled ? 'disabled' : ''}>삭제</button>`
    : '';
  return `
    <section class="knowledge-rail-panel wiki-bulk-move-panel ${disabled ? 'is-idle' : ''}" data-wiki-bulk-move-panel="${escAttr(layerValue)}">
      <div class="wiki-bulk-move-copy">
        <strong>${esc(`선택 ${formatNumber(count)}개`)}</strong>
        <span>${esc(disabled ? '이동할 문서를 선택하세요.' : '선택한 문서를 한 번에 폴더로 이동합니다.')}</span>
      </div>
      <div class="wiki-bulk-move-controls">
        <select data-wiki-bulk-move-target="${escAttr(layerValue)}" ${disabled ? 'disabled' : ''}>
          ${renderWikiFolderOptions(layerValue, target)}
        </select>
        ${deleteButton}
        <button type="button" class="secondary" data-wiki-clear-move-selection="${escAttr(layerValue)}" ${disabled ? 'disabled' : ''}>해제</button>
        <button type="button" data-wiki-bulk-move="${escAttr(layerValue)}" ${disabled ? 'disabled' : ''}>이동</button>
      </div>
    </section>
  `;
}

function wikiSelectionModeEnabled(layer) {
  return Boolean(state.wikiSelectionModeByLayer?.[wikiTreeLayer(layer)]);
}

function renderWikiSelectionModeToggle(layer) {
  const layerValue = wikiTreeLayer(layer);
  const active = wikiSelectionModeEnabled(layerValue);
  return `<button type="button" class="secondary slim-btn wiki-selection-mode-toggle ${active ? 'active' : ''}" data-wiki-toggle-selection-mode="${escAttr(layerValue)}" aria-pressed="${active ? 'true' : 'false'}">${active ? '선택 종료' : '여러 항목'}</button>`;
}

function renderWikiTreeDocActions(row) {
  const pathValue = String(row?.path || '').trim();
  if (!pathValue) return '';
  const editable = canEditWikiDoc(row);
  const moveable = canMoveWikiDoc(row);
  const deletable = canDeleteWikiDoc(row);
  const reorderable = editable && wikiPathLayer(pathValue, row.layer || 'wiki') === 'wiki';
  if (!editable && !moveable && !deletable) return '';
  return `
    <details class="wiki-tree-action-menu wiki-tree-doc-actions">
      <summary aria-label="${escAttr(`${wikiTreeLeafTitle(row)} 관리`)}" title="관리">
        <svg class="wiki-tree-more-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="3" cy="8" r="1.25"></circle>
          <circle cx="8" cy="8" r="1.25"></circle>
          <circle cx="13" cy="8" r="1.25"></circle>
        </svg>
      </summary>
      <div class="wiki-tree-action-popover" role="group" aria-label="문서 작업">
        ${editable ? `<button type="button" class="secondary slim-btn" data-wiki-edit-doc="${escAttr(pathValue)}">이름·내용 편집</button>` : ''}
        ${moveable ? `
          <label class="wiki-tree-action-field">
            <span>폴더 이동</span>
            ${renderWikiMoveControl(row)}
          </label>
        ` : ''}
        ${reorderable ? `
          <div class="wiki-tree-reorder-actions" aria-label="Wiki 순서 변경">
            <button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escAttr(pathValue)}" data-wiki-reorder-dir="-1">위로</button>
            <button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escAttr(pathValue)}" data-wiki-reorder-dir="1">아래로</button>
          </div>
        ` : ''}
        ${deletable ? `<button type="button" class="danger slim-btn" data-wiki-delete-doc="${escAttr(pathValue)}">삭제</button>` : ''}
      </div>
    </details>
  `;
}

function renderWikiTreeLeaf(row, depth) {
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  const active = String(row.path || '') === String(state.wikiSelectedPath || '');
  const title = wikiTreeLeafTitle(row);
  const moveable = canMoveWikiDoc(row);
  const checked = isWikiMoveDocSelected(row.path);
  const selectionMode = checked || wikiSelectionModeEnabled(row.layer || wikiPathLayer(row.path));
  return `
    <div class="wiki-tree-row wiki-tree-page-shell ${selectionMode ? 'selection-mode' : ''} depth-${leafDepth}">
      <label class="wiki-tree-select-box" title="여러 항목 선택">
        <input type="checkbox" aria-label="${escAttr(`${title} 여러 항목 선택`)}" data-wiki-select-move-doc="${escAttr(row.path || '')}" data-wiki-select-move-layer="${escAttr(row.layer || wikiPathLayer(row.path))}" ${checked ? 'checked' : ''} ${moveable ? '' : 'disabled'} />
      </label>
      <button type="button" class="wiki-tree-page ${active ? 'active' : ''}" data-wiki-select-doc="${escAttr(row.path || '')}" role="treeitem" aria-selected="${active ? 'true' : 'false'}" aria-label="${escAttr(`${title} 열기`)}">
        <span class="wiki-tree-page-copy" title="${escAttr(title)}">
          <strong>${esc(title)}</strong>
        </span>
      </button>
      ${renderWikiTreeDocActions(row)}
    </div>
  `;
}

function renderWikiTreeFolderActions(folderPath, layer, rootFolder) {
  return `
    <details class="wiki-tree-action-menu wiki-tree-folder-actions">
      <summary aria-label="${escAttr(`${folderPath} 폴더 관리`)}" title="폴더 관리">
        <svg class="wiki-tree-more-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <circle cx="3" cy="8" r="1.25"></circle>
          <circle cx="8" cy="8" r="1.25"></circle>
          <circle cx="13" cy="8" r="1.25"></circle>
        </svg>
      </summary>
      <div class="wiki-tree-action-popover" role="group" aria-label="폴더 작업">
        <button type="button" class="secondary slim-btn" data-wiki-add-folder="${escAttr(folderPath)}" data-wiki-folder-layer="${escAttr(layer)}">하위 폴더 추가</button>
        ${rootFolder ? '' : `
          <button type="button" class="secondary slim-btn" data-wiki-rename-folder="${escAttr(folderPath)}" data-wiki-folder-layer="${escAttr(layer)}">이름 변경</button>
          <button type="button" class="secondary slim-btn" data-wiki-move-folder="${escAttr(folderPath)}" data-wiki-folder-layer="${escAttr(layer)}">이동</button>
          <button type="button" class="danger slim-btn" data-wiki-delete-folder="${escAttr(folderPath)}" data-wiki-folder-layer="${escAttr(layer)}">삭제</button>
        `}
      </div>
    </details>
  `;
}

function wikiTreeRenderedPageLimit(node, context = {}) {
  if (!context.largeTree || context.filterActive) return Number.POSITIVE_INFINITY;
  if (!node || !Array.isArray(node.pages)) return Number.POSITIVE_INFINITY;
  return WIKI_TREE_NODE_PAGE_RENDER_LIMIT;
}

function renderWikiTreeOverflow(total, rendered, depth) {
  const remaining = Math.max(0, Number(total || 0) - Number(rendered || 0));
  if (!remaining) return '';
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  return `
    <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="note">
      <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
      <span class="wiki-tree-page-copy">
        <strong>${esc(`추가 ${formatNumber(remaining)}개`)}</strong>
        <small>더 보기</small>
      </span>
    </div>
  `;
}

function renderWikiTreeLoadMoreRow(payload, depth, layer, parentPath) {
  const docs = Array.isArray(payload?.docs) ? payload.docs : [];
  const remaining = Math.max(0, Number(payload?.direct_doc_count || 0) - docs.length);
  if (!remaining || !wikiTreeHasMoreDocs(payload)) return '';
  const layerValue = wikiTreeLayer(layer);
  const pathValue = normalizeWikiTreeParentPath(layerValue, parentPath);
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  return `
    <button type="button" class="wiki-tree-row wiki-tree-overflow wiki-tree-load-more depth-${leafDepth}" data-wiki-tree-load-more="${escAttr(pathValue)}" data-wiki-tree-layer="${escAttr(layerValue)}">
      <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
      <span class="wiki-tree-page-copy">
        <strong>${esc(`추가 ${formatNumber(remaining)}개`)}</strong>
        <small>아래로 스크롤하면 더 불러옵니다.</small>
      </span>
    </button>
  `;
}

function renderWikiFilterLoadMoreRow(layer) {
  const layerValue = wikiTreeLayer(layer);
  const cache = wikiFilterCache(layerValue);
  if (!cache?.hasMore) return '';
  const loading = wikiFilterLoading(layerValue);
  const loaded = Array.isArray(cache.docs) ? cache.docs.length : 0;
  return `
    <button type="button" class="wiki-tree-row wiki-tree-overflow wiki-tree-load-more depth-0" data-wiki-filter-load-more="${escAttr(layerValue)}" ${loading ? 'disabled' : ''}>
      <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
      <span class="wiki-tree-page-copy">
        <strong>${esc(loading ? 'Loading...' : 'Load more')}</strong>
        <small>${esc(`${formatNumber(loaded)} loaded`)}</small>
      </span>
    </button>
  `;
}

function wikiLazyTreeFolderExpanded(folderPath) {
  const key = String(folderPath || '').trim();
  return Boolean(key) && state.wikiTreeCollapsedPaths[key] === false;
}

function renderWikiTreeLoadingRow(depth) {
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  return `
    <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="status">
      <span class="wiki-tree-page-icon" aria-hidden="true">...</span>
      <span class="wiki-tree-page-copy"><strong>불러오는 중</strong></span>
    </div>
  `;
}

function renderWikiTreeErrorRow(message, depth) {
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  return `
    <div class="wiki-tree-row wiki-tree-overflow depth-${leafDepth}" role="alert">
      <span class="wiki-tree-page-icon" aria-hidden="true">!</span>
      <span class="wiki-tree-page-copy"><strong>${esc(message || '목록을 불러오지 못했습니다.')}</strong></span>
    </div>
  `;
}

function renderLazyWikiFolder(folder, depth, layer) {
  const folderDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  const folderPath = String(folder?.path || '').trim();
  if (!folderPath) return '';
  const layerValue = wikiTreeLayer(layer || folder.layer);
  const expanded = wikiLazyTreeFolderExpanded(folderPath);
  const childDocCount = Number(folder?.child_doc_count ?? folder?.doc_count ?? 0);
  const rootFolder = folderPath === 'raw' || folderPath === 'wiki';
  const childPayload = expanded ? wikiTreeChildrenForPath(layerValue, folderPath) : null;
  const loading = expanded && isWikiTreePathLoading(layerValue, folderPath);
  const error = expanded ? wikiTreePathError(layerValue, folderPath) : '';
  const childDocs = Array.isArray(childPayload?.docs) ? childPayload.docs : [];
  const childFolders = Array.isArray(childPayload?.folders) ? childPayload.folders : [];
  const fallbackName = folderPath.split('/').filter(Boolean).pop() || folderPath;
  const childHtml = expanded
    ? [
        loading ? renderWikiTreeLoadingRow(folderDepth) : '',
        error ? renderWikiTreeErrorRow(error, folderDepth) : '',
        childDocs.map((row) => renderWikiTreeLeaf(row, folderDepth)).join(''),
        renderWikiTreeLoadMoreRow(childPayload, folderDepth, layerValue, folderPath),
        childFolders.map((child) => renderLazyWikiFolder(child, folderDepth + 1, layerValue)).join('')
      ].join('')
    : '';
  return `
    <section class="wiki-tree-folder depth-${folderDepth}" role="none">
      <button type="button" class="wiki-tree-folder-head" data-wiki-toggle-tree="${escAttr(folderPath)}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}">
        <span class="wiki-tree-caret" aria-hidden="true">${expanded ? 'v' : '>'}</span>
        <span class="wiki-tree-folder-name">${esc(folder.name || fallbackName)}</span>
        <span class="wiki-tree-count">${esc(`${formatNumber(childDocCount)}개`)}</span>
      </button>
      ${renderWikiTreeFolderActions(folderPath, layerValue, rootFolder)}
      <div class="wiki-tree-children ${expanded ? '' : 'collapsed'}" role="group">
        ${childHtml}
      </div>
    </section>
  `;
}

function renderLazyWikiTree(layer) {
  const layerValue = wikiTreeLayer(layer);
  const rootPath = wikiTreeRootPath(layerValue);
  const root = wikiTreeChildrenForPath(layerValue, rootPath);
  if (isWikiTreePathLoading(layerValue, rootPath)) return renderWikiTreeLoadingRow(0);
  const error = wikiTreePathError(layerValue, rootPath);
  if (error) return renderWikiTreeErrorRow(error, 0);
  if (!root) return '<p class="empty-note">목록을 불러오지 않았습니다.</p>';
  const docs = Array.isArray(root.docs) ? root.docs : [];
  const folders = Array.isArray(root.folders) ? root.folders : [];
  if (!docs.length && !folders.length) return `<p class="empty-note">${layerValue === 'raw' ? 'Source가 없습니다.' : 'Wiki가 없습니다.'}</p>`;
  return `
    <div class="wiki-tree-list" role="tree" aria-label="Wiki tree">
      ${docs.map((row) => renderWikiTreeLeaf(row, 0)).join('')}
      ${renderWikiTreeLoadMoreRow(root, 0, layerValue, rootPath)}
      ${folders.map((folder) => renderLazyWikiFolder(folder, 1, layerValue)).join('')}
    </div>
  `;
}

function renderWikiTreeNode(node, depth = 0, context = {}) {
  if (!node) return '';
  const folderDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  const root = node.name === 'root';
  const expanded = root || wikiTreeNodeExpanded(node.parts, context);
  const childDocCount = wikiTreePageCount(node, context);
  const sortedPages = expanded ? [...(node.pages || [])].sort(compareWikiTreePages) : [];
  const pageLimit = wikiTreeRenderedPageLimit(node, context);
  const visiblePages = Number.isFinite(pageLimit) ? sortedPages.slice(0, pageLimit) : sortedPages;
  const pagesHtml = visiblePages
    .map((row) => renderWikiTreeLeaf(row, folderDepth))
    .join('');
  const overflowHtml = renderWikiTreeOverflow(sortedPages.length, visiblePages.length, folderDepth);
  const childrenHtml = expanded
    ? [...node.children.values()]
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .map((child) => renderWikiTreeNode(child, folderDepth + 1, context))
      .join('')
    : '';
  if (root) return `${pagesHtml}${overflowHtml}${childrenHtml}`;
  const nodeKey = wikiTreeNodeKey(node.parts);
  const layer = node.parts[0] === 'raw' ? 'raw' : 'wiki';
  const rootFolder = nodeKey === 'raw' || nodeKey === 'wiki';
  return `
    <section class="wiki-tree-folder depth-${folderDepth}" role="none">
      <button type="button" class="wiki-tree-folder-head" data-wiki-toggle-tree="${escAttr(nodeKey)}" role="treeitem" aria-expanded="${expanded ? 'true' : 'false'}">
        <span class="wiki-tree-caret" aria-hidden="true">${expanded ? '▾' : '▸'}</span>
        <span class="wiki-tree-folder-name">${esc(node.name)}</span>
        <span class="wiki-tree-count">${esc(`${childDocCount}개`)}</span>
      </button>
      ${renderWikiTreeFolderActions(nodeKey, layer, rootFolder)}
      <div class="wiki-tree-children ${expanded ? '' : 'collapsed'}" role="group">
        ${pagesHtml}${overflowHtml}${childrenHtml}
      </div>
    </section>
  `;
}

function renderWikiStructureList(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const layer = String(options.layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  if (!options.filterActive) return renderLazyWikiTree(layer);
  if (wikiFilterLoading(layer) && !list.length) return renderWikiTreeLoadingRow(0);
  const filterError = wikiFilterError(layer);
  if (filterError && !list.length) return renderWikiTreeErrorRow(filterError, 0);
  const context = createWikiTreeRenderContext(list, layer);
  context.filterActive = Boolean(options.filterActive);
  if (!list.length && !wikiFolders(layer).length) return `<p class="empty-note">${layer === 'raw' ? 'Source가 없습니다.' : 'Wiki가 없습니다.'}</p>`;
  return `
    <div class="wiki-tree-list" role="tree" aria-label="Wiki tree">
      ${renderWikiTreeNode(context.tree, 0, context)}
      ${renderWikiFilterLoadMoreRow(layer)}
    </div>
  `;
}

function renderWikiNavigatorFilters(rows) {
  const tagSet = new Set();
  wikiDocs().forEach((row) => {
    if (row.layer !== 'wiki') return;
    (Array.isArray(row.tags) ? row.tags : []).forEach((tag) => {
      const value = String(tag || '').trim();
      if (value) tagSet.add(value);
    });
  });
  const tags = [...tagSet].sort((a, b) => a.localeCompare(b, 'ko')).slice(0, 24);
  const filterActive =
    String(state.wikiSearchScope || 'all') !== 'all' ||
    String(state.wikiCategoryFilter || 'all') !== 'all' ||
    String(state.wikiSourceFilter || 'all') !== 'all' ||
    String(state.wikiSortMode || 'sidebar') !== 'sidebar' ||
    String(state.wikiTagFilter || '').trim();
  return `
    <details class="wiki-filter-details" ${filterActive ? 'open' : ''}>
      <summary>
        <span>필터 / 정렬</span>
        <strong>${esc(`${rows.length}개`)}</strong>
      </summary>
      <div class="wiki-navigator-filter-grid">
        <label class="field">
          <span>검색 범위</span>
          <select id="wikiSearchScope">
            <option value="all" ${state.wikiSearchScope === 'all' ? 'selected' : ''}>전체</option>
            <option value="title" ${state.wikiSearchScope === 'title' ? 'selected' : ''}>제목만</option>
            <option value="tag" ${state.wikiSearchScope === 'tag' ? 'selected' : ''}>태그만</option>
          </select>
        </label>
        <label class="field">
          <span>카테고리</span>
          <select id="wikiCategoryFilter">
            ${renderWikiCategoryOptions(state.wikiCategoryFilter, { includeAll: true })}
          </select>
        </label>
        <label class="field">
          <span>Source</span>
          <select id="wikiSourceFilter">
            <option value="all" ${state.wikiSourceFilter === 'all' ? 'selected' : ''}>전체</option>
            <option value="linked" ${state.wikiSourceFilter === 'linked' ? 'selected' : ''}>Source 연결</option>
            <option value="unlinked" ${state.wikiSourceFilter === 'unlinked' ? 'selected' : ''}>Source 없음</option>
          </select>
        </label>
        <label class="field">
          <span>정렬</span>
          <select id="wikiSortMode">
            <option value="sidebar" ${state.wikiSortMode === 'sidebar' ? 'selected' : ''}>Sidebar 순서</option>
            <option value="updated" ${state.wikiSortMode === 'updated' ? 'selected' : ''}>최근 수정</option>
            <option value="title" ${state.wikiSortMode === 'title' ? 'selected' : ''}>Title A-Z</option>
            <option value="source" ${state.wikiSortMode === 'source' ? 'selected' : ''}>Source 연결 우선</option>
          </select>
        </label>
      </div>
      ${state.wikiTagFilter ? `
        <div class="wiki-active-filter">
          <span class="pill good">#${esc(state.wikiTagFilter)}</span>
          <button type="button" class="secondary slim-btn" data-wiki-clear-tag-filter="1">태그 해제</button>
        </div>
      ` : ''}
      ${tags.length ? `
        <div class="wiki-tag-cloud" aria-label="Wiki tags">
          ${tags.map((tag) => `<button type="button" class="pill subtle wiki-tag-button ${tag === state.wikiTagFilter ? 'active' : ''}" data-wiki-filter-tag="${escAttr(tag)}">#${esc(tag)}</button>`).join('')}
        </div>
      ` : ''}
    </details>
  `;
}

function renderWikiRawToolbar() {
  return `
    <section class="knowledge-rail-panel knowledge-library-panel wiki-raw-composer">
      <div class="panel-head compact knowledge-section-head">
        <div>
          <p class="eyebrow">SOURCES</p>
          <h3>원본 탐색기</h3>
        </div>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-wiki-add-folder="raw" data-wiki-folder-layer="raw">새 폴더</button>
          <button type="button" data-wiki-new-raw="1">새 Source</button>
        </div>
      </div>
    </section>
  `;
}

function wikiEditButtonHtml(doc, options = {}) {
  if (!doc || (options.requirePermission !== false && !canEditWikiDoc(doc))) return '';
  const classAttr = options.className ? ` class="${escAttr(options.className)}"` : '';
  return `<button type="button"${classAttr} data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>`;
}

function wikiDeleteButtonHtml(doc) {
  if (!canDeleteWikiDoc(doc)) return '';
  return `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>`;
}

function wikiSaveCancelButtonsHtml(doc, options = {}) {
  const createMode = Boolean(options.createMode);
  const raw = Boolean(options.raw);
  const saveButton = createMode
    ? raw
      ? '<button type="button" data-wiki-create-raw="1">원본 저장</button>'
      : '<button type="button" data-wiki-create-doc="1">Wiki 저장</button>'
    : `<button type="button" data-wiki-save-doc="${escAttr(doc.path)}">저장</button>`;
  return `
    ${saveButton}
    <button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>
    ${!createMode ? wikiDeleteButtonHtml(doc) : ''}
  `;
}

function renderWikiDocActionStrip(doc, options = {}) {
  if (!doc) return '';
  const raw = doc.layer === 'raw';
  const editable = Boolean(options.editable);
  const createMode = Boolean(options.createMode);
  if (editable || createMode) {
    const actionLabel = createMode ? raw ? '새 원본 저장' : 'Wiki 저장' : raw ? '원본 저장' : 'Wiki 저장';
    return `
      <section class="knowledge-action-strip">
        <div>
          <span class="knowledge-action-kicker">${esc(createMode ? 'CREATE' : 'EDIT')}</span>
          <strong>${esc(actionLabel)}</strong>
        </div>
        <div class="toolbar wrap knowledge-action-buttons">
          ${wikiSaveCancelButtonsHtml(doc, { createMode, raw })}
        </div>
      </section>
    `;
  }
  if (raw) {
    const materializing = String(state.wikiMaterializingPath || '') === String(doc.path || '');
    const linkedWikiPaths = Array.isArray(doc.linked_wiki_paths) ? doc.linked_wiki_paths.filter(Boolean) : [];
    const wikiLinkCount = Number(doc.wiki_link_count || linkedWikiPaths.length || 0);
    const linkedWikiActions = linkedWikiPaths.length > 1
      ? `
        <select class="wiki-linked-page-select" data-wiki-linked-page-select="${escAttr(doc.path || '')}" aria-label="연결된 Wiki">
          <option value="">Wiki 선택</option>
          ${linkedWikiPaths.map((wikiPath) => `<option value="${escAttr(wikiPath)}">${esc(wikiDocByPath(wikiPath)?.title || wikiPath)}</option>`).join('')}
        </select>
      `
      : linkedWikiPaths.length === 1
        ? `<button type="button" class="secondary" data-wiki-open-linked-wiki="${escAttr(linkedWikiPaths[0])}">Wiki 보기</button>`
        : '';
    return `
      <section class="knowledge-action-strip wiki-source-command-strip">
        <div class="toolbar knowledge-action-buttons wiki-source-primary-actions">
          ${wikiLinkCount > 0 ? `<span class="knowledge-record-flag good">${esc(wikiLinkCount === 1 ? 'Wiki 추가됨' : `${wikiLinkCount}개 Wiki`)}</span>` : ''}
          <span class="wiki-source-dirty-badge ${wikiSourceDraftIsDirty(doc.path) ? '' : 'hidden'}" data-wiki-source-dirty="${escAttr(doc.path)}" ${wikiSourceDraftIsDirty(doc.path) ? '' : 'hidden'}>저장 안 됨</span>
          <button type="button" data-wiki-save-and-materialize="${escAttr(doc.path)}" data-wiki-materialize="${escAttr(doc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM Wiki 생성 중' : 'LLM으로 Wiki 생성'}</button>
          <button type="button" class="secondary" data-wiki-save-source-body="${escAttr(doc.path)}" ${!materializing && wikiSourceDraftIsDirty(doc.path) ? '' : 'disabled'}>Source만 저장</button>
          <details class="wiki-source-more-actions" ${materializing ? 'inert' : ''}>
            <summary aria-label="Source 관리 작업 더보기">더보기</summary>
            <div class="wiki-source-more-actions-menu">
              <button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(doc.path)}">${wikiLinkCount > 0 ? 'Wiki 갱신안 만들기' : 'Wiki 변경안 만들기'}</button>
              ${renderWikiMoveControl(doc)}
              ${linkedWikiActions}
              ${wikiEditButtonHtml(doc, { className: 'secondary', requirePermission: false })}
              ${wikiDeleteButtonHtml(doc)}
            </div>
          </details>
        </div>
      </section>
    `;
  }
  if (!canEditWikiDoc(doc) && !canDeleteWikiDoc(doc)) return '';
  return `
    <section class="knowledge-action-strip muted">
      <div>
        <span class="knowledge-action-kicker">WIKI</span>
        <strong>페이지 관리</strong>
      </div>
      <div class="toolbar wrap knowledge-action-buttons">
        ${wikiEditButtonHtml(doc)}
        ${renderWikiMoveControl(doc)}
        ${wikiDeleteButtonHtml(doc)}
      </div>
    </section>
  `;
}

function renderWikiDocBody(doc, options = {}) {
  const editable = Boolean(options.editable);
  const raw = doc?.layer === 'raw';
  const label = raw ? '원본 본문' : 'Markdown 본문';
  const bodyMarkdown = raw ? wikiSourceDraftValue(doc) : String(doc?.body_markdown || '');
  const rawBodySizeMeter = raw ? renderWikiRawBodySizeMeter(bodyMarkdown) : '';
  if (editable) {
    return `
      <label class="field knowledge-body-field knowledge-flex-field">
        <span>${esc(label)}</span>
        <textarea id="wikiDetailBody">${esc(bodyMarkdown)}</textarea>
        ${rawBodySizeMeter}
      </label>
    `;
  }
  if (raw) {
    return `
      <section class="field knowledge-body-field knowledge-flex-field wiki-raw-editor-section wiki-raw-body-panel" aria-label="${escAttr(label)}">
        <div class="knowledge-markdown-head">
          <span>${esc(label)}</span>
          <span class="pill subtle">Markdown</span>
        </div>
        <textarea data-wiki-source-body="${escAttr(doc?.path || '')}" spellcheck="false">${esc(bodyMarkdown)}</textarea>
        ${rawBodySizeMeter}
      </section>
    `;
  }

  return `
    <section class="knowledge-markdown-section knowledge-flex-field" aria-label="${escAttr(label)}">
      <div class="knowledge-markdown-head">
        <span>${esc(label)}</span>
        <span class="pill subtle">Markdown</span>
      </div>
      <div class="wiki-markdown-render-host" data-wiki-markdown-doc="${escAttr(doc?.path || '')}"></div>
    </section>
  `;
}

function unmountWikiMarkdownHosts(root) {
  if (!root || typeof window.ChatMarkdownViewer?.unmountMarkdown !== 'function') return;
  root.querySelectorAll('[data-wiki-markdown-doc], [data-wiki-change-set-preview]').forEach((host) => {
    window.ChatMarkdownViewer.unmountMarkdown(host);
  });
}

function renderWikiChangeSetPreview(host) {
  if (!host) return;
  const review = host.closest('[data-wiki-change-set-review]');
  const markdown = String(review?.querySelector('[data-wiki-change-set-body]')?.value || '');
  if (window.ChatMarkdownViewer?.renderMarkdown) {
    window.ChatMarkdownViewer.renderMarkdown(host, {
      content: markdown,
      emptyText: '본문이 없습니다.',
      citations: buildMarkdownCitationMap(markdown),
      messageKey: `wiki-change-set:${host.dataset.wikiChangeSetPreview || ''}`
    });
    return;
  }
  host.innerHTML = markdown.trim()
    ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
    : '<p class="empty-note">본문이 없습니다.</p>';
}

function renderWikiMarkdownHosts(root) {
  if (!root) return;
  root.querySelectorAll('[data-wiki-markdown-doc]').forEach((host) => {
    const doc = wikiDocByPath(host.dataset.wikiMarkdownDoc);
    const markdown = String(doc?.body_markdown || '');
    if (window.ChatMarkdownViewer?.renderMarkdown) {
      window.ChatMarkdownViewer.renderMarkdown(host, {
        content: markdown,
        emptyText: '본문이 없습니다.',
        citations: buildMarkdownCitationMap(markdown),
        messageKey: String(doc?.path || host.dataset.wikiMarkdownDoc || 'wiki-doc')
      });
      return;
    }
    host.innerHTML = markdown.trim()
      ? `<pre class="knowledge-code-block wiki-markdown-fallback">${esc(markdown)}</pre>`
      : '<p class="empty-note">본문이 없습니다.</p>';
  });
  root.querySelectorAll('[data-wiki-change-set-preview]').forEach((host) => {
    renderWikiChangeSetPreview(host);
  });
}

function setKnowledgeDetailHtml(detail, html) {
  if (!detail) return;
  unmountWikiMarkdownHosts(detail);
  detail.innerHTML = html;
  renderWikiMarkdownHosts(detail);
}

function wikiChangeBodyPreview(value, maxChars = 24000) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}\n\n... ${formatNumber(text.length - maxChars)} chars omitted ...`;
}

function wikiChangeLineStats(beforeValue, afterValue) {
  const before = String(beforeValue || '').split(/\r?\n/);
  const after = String(afterValue || '').split(/\r?\n/);
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  const added = after.filter((line) => !beforeSet.has(line)).length;
  const removed = before.filter((line) => !afterSet.has(line)).length;
  return { added, removed };
}

function renderWikiLegacyCoverageReview(changeSet) {
  const coverage = changeSet?.coverage || {};
  if (Number(coverage.version || 0) !== 1) return '';
  const units = Array.isArray(coverage.units) ? coverage.units : [];
  const missingUnits = units.filter((unit) => unit.status === 'missing');
  const omittedUnits = units.filter((unit) => unit.status === 'omitted');
  const percent = Number.isFinite(Number(coverage.coveragePercent)) ? Number(coverage.coveragePercent) : 0;
  const tone = missingUnits.length ? 'danger' : omittedUnits.length ? 'warning' : 'good';
  const statusLabel = missingUnits.length ? '누락 있음' : omittedUnits.length ? '제외 검토 필요' : '원본 보존 완료';
  const missingHtml = missingUnits.length ? `
    <section class="wiki-coverage-exceptions danger" aria-label="원본 누락 항목">
      <h5>반영되지 않은 원본 ${esc(formatNumber(missingUnits.length))}개</h5>
      ${missingUnits.map((unit) => `<article class="wiki-coverage-unit"><code>${esc(unit.unitId)}</code><pre>${esc(wikiChangeBodyPreview(unit.text, 600))}</pre></article>`).join('')}
    </section>
  ` : '';
  const omittedHtml = omittedUnits.length ? `
    <section class="wiki-coverage-exceptions warning" aria-label="원본 제외 후보">
      <div class="wiki-coverage-section-head">
        <div><h5>제외 후보 ${esc(formatNumber(omittedUnits.length))}개</h5><p>메뉴·중복·광고처럼 Wiki에 넣지 않을 항목만 개별 승인하세요.</p></div>
      </div>
      ${omittedUnits.map((unit) => {
        const accepted = wikiChangeSetOmissionAccepted(state.wikiChangeSetAcceptedOmissionsById, changeSet, unit.unitId);
        return `<label class="wiki-coverage-omission ${accepted ? 'accepted' : ''}">
          <input type="checkbox" data-wiki-coverage-omission="${escAttr(unit.unitId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}" ${accepted ? 'checked' : ''} />
          <span class="wiki-coverage-omission-copy">
            <strong>${esc(unit.omissionReason || '제외 후보')}</strong>
            ${unit.omissionNote ? `<small>${esc(unit.omissionNote)}</small>` : ''}
            <code>${esc(unit.unitId)}</code>
            <span>${esc(wikiChangeBodyPreview(unit.text, 500))}</span>
          </span>
        </label>`;
      }).join('')}
    </section>
  ` : '';
  const exceptionCount = missingUnits.length + omittedUnits.length;
  const exceptionHtml = exceptionCount ? `
    <details class="wiki-coverage-exception-details ${tone}" ${missingUnits.length ? 'open' : ''}>
      <summary>
        <span>${esc(missingUnits.length ? `누락 ${formatNumber(missingUnits.length)}개 확인` : `제외 후보 ${formatNumber(omittedUnits.length)}개 검토`)}</span>
        <span class="wiki-status-badge ${escAttr(tone)} compact">${esc(formatNumber(exceptionCount))}</span>
      </summary>
      <div class="wiki-coverage-exception-body">
        ${missingHtml}
        ${omittedHtml}
      </div>
    </details>
  ` : '';
  return `
    <section class="wiki-coverage-review ${tone}" data-wiki-coverage-status="${escAttr(coverage.status || '')}">
      <div class="wiki-coverage-head">
        <div class="wiki-coverage-summary-copy">
          <span class="wiki-coverage-status-dot" aria-hidden="true"></span>
          <div>
            <h4>${esc(statusLabel)}</h4>
            <p class="panel-copy">원본 블록 ${esc(formatNumber(coverage.coveredCount || 0))}/${esc(formatNumber(coverage.sourceUnitCount || units.length))} 보존</p>
          </div>
        </div>
        <span class="wiki-status-badge ${escAttr(tone)}">${esc(`${percent}%`)}</span>
      </div>
      ${exceptionHtml}
    </section>
  `;
}

function renderWikiCoverageReview(changeSet) {
  const coverage = changeSet?.coverage || {};
  if (Number(coverage.version || 0) !== 1) return '';
  const units = Array.isArray(coverage.units) ? coverage.units : [];
  const missingUnits = units.filter((unit) => unit.status === 'missing');
  const literalMissing = units.flatMap((unit) => (Array.isArray(unit.literalMissing) ? unit.literalMissing : [])
    .map((literal) => ({ unitId: unit.unitId, literal })));
  const omittedUnits = units.filter((unit) => unit.status === 'omitted');
  const status = String(coverage.status || '').toLowerCase();
  const tone = status === 'incomplete' || missingUnits.length ? 'warning' : status === 'omitted' || omittedUnits.length ? 'neutral' : 'good';
  const statusLabel = tone === 'warning' ? '누락 가능 내용 안내' : tone === 'neutral' ? '자동 제외 내용 안내' : '원본 반영 검사 완료';
  const missingHtml = missingUnits.length ? `
    <section class="wiki-coverage-exceptions warning" aria-label="누락 가능 내용">
      <h5>누락 가능 내용</h5>
      ${missingUnits.map((unit) => `<article class="wiki-coverage-unit"><code>${esc(unit.unitId)}</code><span>${esc(wikiChangeBodyPreview(unit.text, 600))}</span></article>`).join('')}
    </section>
  ` : '';
  const literalMissingHtml = literalMissing.length ? `
    <section class="wiki-coverage-exceptions warning" aria-label="정확한 값 누락">
      <h5>정확한 값 누락</h5>
      ${literalMissing.map((row) => `<article class="wiki-coverage-literal-missing"><code>${esc(row.unitId)}</code><span>${esc(row.literal)}</span></article>`).join('')}
    </section>
  ` : '';
  const omissionHtml = omittedUnits.length ? `
    <section class="wiki-coverage-exceptions neutral" aria-label="자동 제외 내용">
      <div class="wiki-coverage-section-head">
        <div><h5>자동 제외 내용</h5><p>탐색·중복·광고처럼 Wiki 본문에 넣지 않은 원본 단위입니다.</p></div>
      </div>
      ${omittedUnits.map((unit) => `<article class="wiki-coverage-auto-omission">
        <span class="wiki-coverage-omission-copy">
          <strong>${esc(unit.omissionReason || '자동 제외')}</strong>
          ${unit.omissionNote ? `<small>${esc(unit.omissionNote)}</small>` : ''}
          <code>${esc(unit.unitId)}</code>
          <span>${esc(wikiChangeBodyPreview(unit.text, 500))}</span>
        </span>
      </article>`).join('')}
    </section>
  ` : '';
  const percent = Number.isFinite(Number(coverage.coveragePercent)) ? Number(coverage.coveragePercent) : 0;
  return `
    <section class="wiki-coverage-review ${tone}" data-wiki-coverage-status="${escAttr(coverage.status || '')}">
      <div class="wiki-coverage-head">
        <div class="wiki-coverage-summary-copy">
          <span class="wiki-coverage-status-dot" aria-hidden="true"></span>
          <div>
            <h4>${esc(statusLabel)}</h4>
            <p class="panel-copy">원본 블록 ${esc(formatNumber(coverage.coveredCount || 0))}/${esc(formatNumber(coverage.sourceUnitCount || units.length))} 보존 · 안내는 반영을 막지 않습니다.</p>
          </div>
        </div>
        <span class="wiki-status-badge ${escAttr(tone)}">${esc(`${percent}%`)}</span>
      </div>
      ${missingHtml}
      ${literalMissingHtml}
      ${omissionHtml}
    </section>
  `;
}

function renderWikiMaterializeChangeSetReview(changeSet, options = {}) {
  const item = changeSet.items[0];
  const draft = materializeDraftForChangeSet(changeSet, state.wikiMaterializeDraftsById);
  const status = String(changeSet.status || 'draft').toLowerCase();
  const sourcePath = String(changeSet.sourcePath || options.sourcePath || '').trim();
  const current = state.wikiChangeSetCurrentDocs?.[item.targetPath] || null;
  const currentBody = String(current?.body_markdown || current?.bodyMarkdown || '');
  const statusTone = status === 'conflict' ? 'danger' : status === 'applied' ? 'good' : 'accent';
  const applyBlocked = status === 'conflict';
  return `
    <section class="wiki-materialize-pane wiki-change-set-review" data-wiki-change-set-review="${escAttr(changeSet.id)}">
      <div class="wiki-materialize-head">
        <div>
          <p class="eyebrow">변경 검토</p>
          <h3>${esc(changeSet.summary || item.title || 'Wiki 초안')}</h3>
          ${sourcePath ? `<p class="panel-copy">Source: ${esc(sourcePath)}</p>` : ''}
        </div>
        <span class="wiki-status-badge ${escAttr(statusTone)}" data-wiki-freshness="${escAttr(status === 'conflict' ? 'conflict' : 'draft_ready')}">${esc(status === 'conflict' ? '충돌' : '초안 준비')}</span>
      </div>
      ${renderWikiCoverageReview(changeSet)}
      <article class="wiki-change-set-editor" data-wiki-change-set-editor="${escAttr(changeSet.id)}">
        <div class="wiki-change-set-fields">
          <label class="field"><span>제목</span><input data-wiki-change-set-title value="${escAttr(draft.title)}" /></label>
          <label class="field"><span>요약</span><input data-wiki-change-set-summary value="${escAttr(draft.summary)}" /></label>
          <label class="field"><span>태그</span><input data-wiki-change-set-tags value="${escAttr(draft.tags.join(', '))}" /></label>
          <div class="field wiki-change-set-target"><span>대상 Wiki</span><code>${esc(item.targetPath)}</code></div>
        </div>
        <div class="wiki-change-set-editor-grid">
          <label class="field knowledge-body-field wiki-change-set-body-editor">
            <span>Markdown 본문</span>
            <textarea data-wiki-change-set-body="${escAttr(draft.itemId)}" spellcheck="false">${esc(draft.bodyMarkdown)}</textarea>
          </label>
          <section class="wiki-change-set-preview-panel" aria-label="Markdown 미리보기">
            <div class="knowledge-markdown-head"><span>Markdown 미리보기</span><span class="pill subtle">Preview</span></div>
            <div class="wiki-change-set-preview" data-wiki-change-set-preview="${escAttr(changeSet.id)}"></div>
          </section>
        </div>
      </article>
      <details class="wiki-change-existing">
        <summary><span>기존 Wiki 내용</span><code>${esc(item.targetPath)}</code></summary>
        <pre>${esc(wikiChangeBodyPreview(currentBody || '(새 Wiki 문서)'))}</pre>
      </details>
      <div class="wiki-change-set-footer">
        <p class="panel-copy">${status === 'conflict' ? '기준 revision이 달라 반영할 수 없습니다. 새 초안을 만들어 다시 검토하세요.' : '제목, 요약, 태그, 본문을 편집한 뒤 반영하세요. 원본 반영 검사의 누락·제외 안내는 참고용입니다.'}</p>
        <div class="toolbar wrap wiki-materialize-actions">
          <button type="button" class="secondary danger-outline" data-wiki-reject-change-set="${escAttr(changeSet.id)}">전체 거절</button>
          <button type="button" data-wiki-apply-change-set="${escAttr(changeSet.id)}" ${applyBlocked ? 'disabled' : ''}>${status === 'conflict' ? '새 초안 필요' : '반영'}</button>
        </div>
      </div>
    </section>
  `;
}

function renderWikiLegacyChangeSetReview(changeSet, options = {}) {
  const status = String(changeSet.status || 'draft').toLowerCase();
  const sourcePath = String(changeSet.sourcePath || options.sourcePath || '').trim();
  const itemsHtml = changeSet.items.map((item) => {
    const current = state.wikiChangeSetCurrentDocs?.[item.targetPath] || null;
    const currentBody = String(current?.body_markdown || current?.bodyMarkdown || '');
    const baseBody = String(item.baseBodyMarkdown || '');
    const showThreeWay = status === 'conflict' && item.changeType !== 'create' && Boolean(item.baseSnapshot || item.baseRevision || item.baseContentHash);
    const beforeBody = showThreeWay ? baseBody : currentBody;
    const afterBody = String(item.bodyMarkdown || '');
    const stats = wikiChangeLineStats(beforeBody, afterBody);
    const included = wikiChangeSetItemIncluded(state.wikiChangeSetIncludedById, changeSet, item.itemId);
    return `
      <article class="wiki-change-set-item ${included ? 'included' : 'excluded'}" data-wiki-change-set-item="${escAttr(item.itemId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}">
        <header class="wiki-change-set-item-head">
          <label class="wiki-change-set-include-label">
            <input type="checkbox" data-wiki-change-set-include="${escAttr(item.itemId)}" data-wiki-change-set-id="${escAttr(changeSet.id)}" ${included ? 'checked' : ''} />
            <span>이번 적용에 포함</span>
          </label>
          <div class="wiki-change-set-item-title">
            <strong>${esc(item.title || item.targetPath)}</strong>
            <code>${esc(item.targetPath)}</code>
          </div>
          <div class="toolbar wrap wiki-change-set-item-meta">
            <span class="wiki-status-badge neutral compact">${esc(item.changeType)}</span>
            <span class="wiki-diff-stat added">+${esc(formatNumber(stats.added))}</span>
            <span class="wiki-diff-stat removed">-${esc(formatNumber(stats.removed))}</span>
            ${item.claims.length ? `<span class="pill subtle">claims ${esc(formatNumber(item.claims.length))}</span>` : ''}
            ${item.evidence.length ? `<span class="pill subtle">evidence ${esc(formatNumber(item.evidence.length))}</span>` : ''}
          </div>
        </header>
        <div class="wiki-change-compare ${showThreeWay ? 'three-way' : ''}" role="group" aria-label="${escAttr(`${item.title || item.targetPath} 변경 비교`)}">
          <section class="wiki-change-version current">
            <div class="wiki-change-version-head"><span>${showThreeWay ? '초안 기준 Wiki' : '기존 Wiki'}</span><span class="pill subtle">${esc(showThreeWay ? `revision ${item.baseRevision || '?'}` : current ? `revision ${current.revision || 1}` : '새 문서')}</span></div>
            <pre>${esc(wikiChangeBodyPreview(beforeBody || '(기존 문서 없음)'))}</pre>
          </section>
          ${showThreeWay ? `<section class="wiki-change-version latest">
            <div class="wiki-change-version-head"><span>현재 Wiki</span><span class="pill warning">revision ${esc(formatNumber(current?.revision || 0))}</span></div>
            <pre>${esc(wikiChangeBodyPreview(currentBody || '(현재 문서 없음)'))}</pre>
          </section>` : ''}
          <section class="wiki-change-version proposed">
            <div class="wiki-change-version-head"><span>제안 Wiki</span><span class="pill accent">LLM draft</span></div>
            <pre>${esc(wikiChangeBodyPreview(afterBody || '(빈 제안)'))}</pre>
          </section>
        </div>
      </article>
    `;
  }).join('');
  const statusTone = status === 'conflict' ? 'danger' : status === 'applied' ? 'good' : 'accent';
  const coverageBlockReason = wikiChangeSetCoverageBlockReason(changeSet, {
    includedById: state.wikiChangeSetIncludedById,
    acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
  });
  const applyBlocked = status === 'conflict' || Boolean(coverageBlockReason);
  return `
    <section class="wiki-materialize-pane wiki-change-set-review" data-wiki-change-set-review="${escAttr(changeSet.id)}">
      <div class="wiki-materialize-head">
        <div>
          <p class="eyebrow">변경 검토</p>
          <h3>${esc(changeSet.summary || `${changeSet.items.length}개 Wiki 변경`)}</h3>
          ${sourcePath ? `<p class="panel-copy">Source: ${esc(sourcePath)}</p>` : ''}
        </div>
        <span class="wiki-status-badge ${escAttr(statusTone)}" data-wiki-freshness="${escAttr(status === 'conflict' ? 'conflict' : 'draft_ready')}">${esc(status === 'conflict' ? '충돌' : '초안 준비')}</span>
      </div>
      ${renderWikiLegacyCoverageReview(changeSet)}
      <div class="wiki-change-set-items">${itemsHtml}</div>
      <div class="wiki-change-set-footer">
        <p class="panel-copy">${status === 'conflict' ? '기준 revision이 달라 적용할 수 없습니다. 충돌한 초안은 거절하고 Source 또는 AI 편집에서 새 초안을 생성하세요.' : coverageBlockReason || '원본 반영 검사를 통과한 선택 문서만 원자적으로 적용합니다.'}</p>
        <div class="toolbar wrap wiki-materialize-actions">
          <button type="button" class="secondary danger-outline" data-wiki-reject-change-set="${escAttr(changeSet.id)}">전체 거절</button>
          <button type="button" data-wiki-apply-change-set="${escAttr(changeSet.id)}" ${applyBlocked ? 'disabled' : ''}>${status === 'conflict' ? '새 초안 필요' : coverageBlockReason ? '검토 완료 필요' : '변경 적용'}</button>
        </div>
      </div>
    </section>
  `;
}

function renderWikiChangeSetReview(materialized, options = {}) {
  const changeSet = normalizeWikiChangeSet(materialized);
  if (!changeSet?.id || !changeSet.items.length) return '';
  return isSingleMaterializeChangeSet(changeSet)
    ? renderWikiMaterializeChangeSetReview(changeSet, options)
    : renderWikiLegacyChangeSetReview(changeSet, options);
}

function renderWikiPendingChangeSetsPanel() {
  const rows = (Array.isArray(state.wikiChangeSets) ? state.wikiChangeSets : [])
    .filter((row) => ['draft', 'draft_ready', 'conflict', 'pending'].includes(String(row?.status || 'draft').toLowerCase()))
    .slice(0, 8);
  if (!rows.length) return '';
  return `
    <details class="knowledge-rail-panel wiki-pending-change-sets">
      <summary><span>변경 검토</span><span class="wiki-status-badge accent compact">${esc(formatNumber(rows.length))}</span></summary>
      <div class="wiki-pending-change-list">
        ${rows.map((row) => `
          <button type="button" class="wiki-pending-change-link" data-wiki-open-change-set="${escAttr(row.id || '')}">
            <strong>${esc(row.summary || `${row.items?.length || 0}개 Wiki 변경`)}</strong>
            <span>${esc(row.sourcePath || row.items?.[0]?.targetPath || '')}</span>
          </button>
        `).join('')}
      </div>
    </details>
  `;
}

function renderWikiSystemMaintenancePanel() {
  const selected = wikiDocByPath(state.wikiSelectedPath);
  const lintPath = selected?.layer === 'wiki' ? selected.path : '';
  return `
    <details class="knowledge-rail-panel knowledge-utility-drawer wiki-system-maintenance-panel">
      <summary><span>유지보수</span><span class="pill subtle">system</span></summary>
      <div class="toolbar wrap wiki-system-doc-actions knowledge-utility-actions">
        <button type="button" class="secondary slim-btn" data-wiki-edit-schema="1">Schema 편집</button>
        <button type="button" class="secondary slim-btn" data-wiki-open-system-doc="index.md">Index 보기</button>
        <button type="button" class="secondary slim-btn" data-wiki-open-system-doc="log.md">Log 보기</button>
        <button type="button" class="secondary slim-btn" data-wiki-run-lint="${escAttr(lintPath)}" ${lintPath ? '' : 'disabled'}>선택 Wiki lint</button>
      </div>
    </details>
  `;
}

function renderMaterializedDocEditor(materialized, options = {}) {
  const materializing = Boolean(options.materializing);
  if (materializing) {
    return `
      <section class="wiki-materialize-pane is-streaming" data-wiki-materialize-status="running" aria-live="polite" aria-busy="true">
        <div class="wiki-materialize-head">
          <div>
            <p class="eyebrow">LLM Wiki 생성</p>
            <h3>Wiki 구조를 정리하는 중…</h3>
          </div>
          <div class="toolbar wiki-materialize-running-actions">
            <span class="pill warning">실행 중</span>
            ${typeof window.appApi?.wikiCancelMaterialize === 'function' ? '<button type="button" class="secondary" data-wiki-cancel-materialize="1">취소</button>' : ''}
          </div>
        </div>
        <div class="wiki-materialize-progress" aria-hidden="true"><span></span></div>
        <p class="panel-copy wiki-materialize-copy">기본 설정으로 원본을 Wiki에 맞게 구성하고 있습니다. 완료되면 검토 가능한 초안을 표시합니다.</p>
      </section>
    `;
  }
  const changeSetReview = renderWikiChangeSetReview(materialized, { sourcePath: materialized?.document?.sourcePath || '' });
  if (changeSetReview) return changeSetReview;
  if (!materialized?.document) {
    return `
      <section class="wiki-materialize-pane muted">
        <div class="wiki-materialize-head">
          <div>
            <p class="eyebrow">LLM Wiki 생성</p>
            <h3>초안 없음</h3>
          </div>
        </div>
        <p class="panel-copy wiki-materialize-copy">LLM으로 Wiki 생성을 누르면 별도 설정 없이 기본값으로 생성하고, 원본 반영 검사 결과를 여기에 표시합니다.</p>
      </section>
    `;
  }
  const doc = materialized.document || {};
  const draftTitle = String(doc.title || '').trim() || 'Wiki 초안';
  return `
    <section class="wiki-materialize-pane" data-wiki-materialized-doc="${escAttr(doc.sourcePath || '')}">
      <div class="wiki-materialize-head">
        <div>
          <p class="eyebrow">LLM 정리본</p>
          <h3>${esc(draftTitle)}</h3>
        </div>
      </div>
      <section class="wiki-materialize-change">
        <div class="field-grid two">
          <label class="field">
            <span>Wiki Path</span>
            <input class="wiki-materialize-target" value="${escAttr(doc.targetPath || '')}" readonly placeholder="wiki/sources/topic.md" />
          </label>
          <label class="field">
            <span>제목</span>
            <input class="wiki-materialize-title" value="${escAttr(doc.title || '')}" />
          </label>
          <label class="field">
            <span>Type</span>
            <input class="wiki-materialize-type" value="${escAttr(doc.type || wikiTypeFromPath(doc.targetPath || ''))}" />
          </label>
          <label class="field">
            <span>Category</span>
            <input class="wiki-materialize-category" value="${escAttr(doc.category || doc.type || wikiTypeFromPath(doc.targetPath || ''))}" list="wikiCategoryOptionsList" />
          </label>
          <label class="field">
            <span>태그</span>
            <input class="wiki-materialize-tags" value="${escAttr(Array.isArray(doc.tags) ? doc.tags.join(', ') : '')}" />
          </label>
          <label class="field">
            <span>요약</span>
            <input class="wiki-materialize-summary" value="${escAttr(doc.summary || '')}" />
          </label>
        </div>
        <section class="knowledge-markdown-section wiki-materialize-markdown-section" aria-label="Wiki 정리본">
          <div class="knowledge-markdown-head">
            <span>정리본</span>
            <span class="pill subtle">Editor</span>
          </div>
          <textarea class="wiki-materialize-body-editor" data-wiki-materialized-body="${escAttr(doc.sourcePath || '')}" spellcheck="false">${esc(doc.bodyMarkdown || '')}</textarea>
        </section>
      </section>
      <div class="toolbar wrap wiki-materialize-actions">
        <button type="button" data-wiki-save-materialized-doc="${escAttr(doc.sourcePath || '')}">정리된 내용을 Wiki로 저장</button>
      </div>
    </section>
  `;
}

function renderWikiSourceReadHeader(doc) {
  const title = wikiSourceDisplayTitle(doc);
  return `
    <header class="wiki-source-read-header">
      <div class="wiki-source-title-block">
        ${renderKnowledgeMobileBackButton()}
        <div>
          <p class="eyebrow">RAW SOURCE</p>
          <h2>${esc(title)}</h2>
          ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
        </div>
      </div>
      <div class="toolbar wrap wiki-source-read-meta">
        ${renderWikiFreshnessBadge(doc)}
        ${renderWikiManagementBadge(doc)}
        <span class="pill subtle">${esc(doc.path || '-')}</span>
        <span class="pill subtle">${esc(`revision ${doc.revision || doc.source_revision || 1}`)}</span>
        <span class="pill subtle">${esc(safeDateLabel(doc.updated_at))}</span>
      </div>
    </header>
  `;
}

function renderWikiDocContextSection(title, count, bodyHtml) {
  const countText = count == null ? '' : String(count);
  return `
    <section class="wiki-context-section">
      <div class="wiki-context-section-head">
        <span>${esc(title)}</span>
        ${countText ? `<span class="pill subtle">${esc(countText)}</span>` : ''}
      </div>
      <div class="wiki-context-section-body">
        ${bodyHtml}
      </div>
    </section>
  `;
}

function renderWikiDocContextPanel(doc) {
  const sourceLinks = wikiDocSourceLinks(doc);
  const outlinks = wikiDocOutlinks(doc);
  const backlinks = wikiDocBacklinks(doc);
  const tags = Array.isArray(doc?.tags) ? doc.tags.filter(Boolean) : [];
  const sourceLinksHtml = sourceLinks.length
    ? `<div class="wiki-inspector-list">${sourceLinks.map((link) => `
        <button type="button" class="wiki-inspector-link" data-wiki-open-source="${escAttr(link.raw_path)}">
          <strong>${esc(link.title || link.raw_path)}</strong>
          <span>${esc([link.raw_path, link.raw_revision ? `rev ${link.raw_revision}` : ''].filter(Boolean).join(' / '))}</span>
          <span class="wiki-inspector-statuses">${renderWikiFreshnessBadge(link.raw || link, { compact: true })}</span>
        </button>
      `).join('')}</div>`
    : '<p class="empty-note compact">No source links</p>';
  const backlinksHtml = backlinks.length
    ? `<div class="wiki-inspector-list">${backlinks.map((row) => `
        <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(row.path)}">
          <strong>${esc(row.title || row.path)}</strong>
          <span>${esc(row.path)}</span>
        </button>
      `).join('')}</div>`
    : '<p class="empty-note compact">No backlinks</p>';
  const outlinksHtml = outlinks.length
    ? `<div class="wiki-inspector-list">${outlinks.map((link) => `
        <button type="button" class="wiki-inspector-link" data-wiki-select-doc="${escAttr(link.target)}">
          <strong>${esc(link.label || link.target)}</strong>
          <span>${esc(link.target)}</span>
        </button>
      `).join('')}</div>`
    : '<p class="empty-note compact">No outlinks</p>';
  const tagsHtml = `
    <div class="toolbar wrap wiki-inspector-tags">
      ${renderWikiInlineTags(doc.tags, { clickable: true })}
    </div>
  `;
  const metaHtml = `
    <dl class="wiki-inspector-meta">
      <dt>Path</dt><dd>${esc(doc.path || '-')}</dd>
      <dt>Category</dt><dd>${esc(wikiPageCategory(doc))}</dd>
      <dt>Type</dt><dd>${esc(doc.type || '-')}</dd>
      <dt>Revision</dt><dd>${esc(String(doc.revision || 1))}</dd>
      <dt>Freshness</dt><dd>${esc(WIKI_FRESHNESS_META[wikiDocFreshnessStatus(doc)]?.label || wikiDocFreshnessStatus(doc))}</dd>
      <dt>Management</dt><dd>${esc(WIKI_MANAGEMENT_META[wikiDocManagementMode(doc)]?.label || wikiDocManagementMode(doc))}</dd>
      <dt>Updated</dt><dd>${esc(safeDateLabel(doc.updated_at))}</dd>
    </dl>
  `;
  const summaryPills = [
    ['Sources', sourceLinks.length],
    ['Backlinks', backlinks.length],
    ['Outlinks', outlinks.length],
    ['Tags', tags.length]
  ].map(([label, count]) => `<span class="pill subtle">${esc(`${label} ${count}`)}</span>`).join('');
  return `
    <details class="wiki-context-panel">
      <summary>
        <span>Wiki Context</span>
        <span class="wiki-context-summary">${summaryPills}</span>
      </summary>
      <div class="wiki-context-grid">
        ${renderWikiDocContextSection('Source Links', sourceLinks.length, sourceLinksHtml)}
        ${renderWikiDocContextSection('Backlinks', backlinks.length, backlinksHtml)}
        ${renderWikiDocContextSection('Outlinks', outlinks.length, outlinksHtml)}
        ${renderWikiDocContextSection('Tags', tags.length, tagsHtml)}
        ${renderWikiDocContextSection('Page Meta', null, metaHtml)}
      </div>
    </details>
  `;
}

function normalizedWikiRevisionsForPath(docPath) {
  const entry = state.wikiRevisionsByPath?.[String(docPath || '')];
  const rows = Array.isArray(entry) ? entry : Array.isArray(entry?.revisions) ? entry.revisions : [];
  return rows.map((row, index) => ({
    ...row,
    revision: Number(row?.revision || row?.revision_number || row?.rev || index + 1),
    sourceRevision: Number(row?.sourceRevision || row?.source_revision || row?.revision || index + 1),
    revisionId: String(row?.revisionId || row?.revision_id || row?.id || ''),
    updatedAt: row?.updatedAt || row?.updated_at || row?.created_at || '',
    title: String(row?.title || ''),
    summary: String(row?.summary || ''),
    managementMode: String(row?.managementMode || row?.management_mode || '')
  })).sort((a, b) => b.revision - a.revision);
}

function renderWikiRevisionPanel(doc) {
  const pathValue = String(doc?.path || '').trim();
  if (!pathValue) return '';
  const rows = normalizedWikiRevisionsForPath(pathValue);
  const loading = Boolean(state.wikiRevisionLoadingPaths?.[pathValue]);
  const loaded = Object.prototype.hasOwnProperty.call(state.wikiRevisionsByPath || {}, pathValue);
  const body = loading
    ? '<p class="empty-note compact">revision을 불러오는 중입니다.</p>'
    : rows.length
      ? `<div class="wiki-revision-list">${rows.map((row) => `
          <article class="wiki-revision-row">
            <div>
              <strong>${doc.layer === 'raw' ? 'source revision' : 'revision'} ${esc(formatNumber(doc.layer === 'raw' ? row.sourceRevision || row.revision || 0 : row.revision || 0))}</strong>
              <span>${esc([safeDateLabel(row.updatedAt), row.managementMode ? WIKI_MANAGEMENT_META[row.managementMode]?.label || row.managementMode : ''].filter(Boolean).join(' · '))}</span>
              ${row.summary ? `<small>${esc(row.summary)}</small>` : ''}
            </div>
            <button type="button" class="secondary slim-btn" data-wiki-restore-revision="${escAttr(pathValue)}" data-wiki-revision="${escAttr(String(row.revision || ''))}" data-wiki-revision-id="${escAttr(row.revisionId)}" ${Number(row.revision || 0) === Number(doc.revision || doc.source_revision || 0) ? 'disabled' : ''}>복원</button>
          </article>
        `).join('')}</div>`
      : loaded
        ? '<p class="empty-note compact">저장된 revision이 없습니다.</p>'
        : '<p class="empty-note compact">필요할 때 revision 기록을 불러옵니다.</p>';
  return `
    <details class="wiki-maintenance-panel wiki-revision-panel" ${loaded ? 'open' : ''}>
      <summary><span>Revision history</span><span class="pill subtle">${esc(loaded ? formatNumber(rows.length) : 'load')}</span></summary>
      <div class="wiki-maintenance-panel-body">
        <div class="toolbar wrap"><button type="button" class="secondary slim-btn" data-wiki-show-revisions="${escAttr(pathValue)}" ${loading ? 'disabled' : ''}>${loading ? '불러오는 중' : '기록 새로고침'}</button></div>
        ${body}
      </div>
    </details>
  `;
}

function wikiLintFindings(result) {
  return Array.isArray(result?.findings)
    ? result.findings
    : Array.isArray(result?.issues)
      ? result.issues
      : [];
}

function wikiLintSummaryText(result, findings) {
  if (!result) return 'Source 연결, freshness, schema, evidence와 끊어진 링크를 점검합니다.';
  if (typeof result.summary === 'string' && result.summary.trim()) return result.summary.trim();
  if (result.summary && typeof result.summary === 'object') {
    const parts = Object.entries(result.summary)
      .filter(([, value]) => Number(value) > 0)
      .map(([key, value]) => `${key} ${formatNumber(value)}`);
    if (parts.length) return parts.join(' · ');
  }
  return findings.length ? `${findings.length}개 점검 항목` : '문제를 찾지 못했습니다.';
}

function renderWikiLintPanel(doc) {
  const pathValue = String(doc?.path || '').trim();
  if (!pathValue) return '';
  const result = state.wikiLintByPath?.[pathValue] || null;
  const findings = wikiLintFindings(result);
  const loading = Boolean(state.wikiLintLoadingPaths?.[pathValue]);
  const summary = wikiLintSummaryText(result, findings);
  return `
    <details class="wiki-maintenance-panel wiki-lint-panel" ${result ? 'open' : ''}>
      <summary><span>Wiki lint</span>${result ? `<span class="wiki-status-badge ${findings.length ? 'warning' : 'good'} compact">${esc(findings.length ? `${findings.length} findings` : 'clean')}</span>` : ''}</summary>
      <div class="wiki-maintenance-panel-body">
        <div class="wiki-maintenance-head">
          <p class="panel-copy">${esc(summary)}</p>
          <button type="button" class="secondary slim-btn" data-wiki-run-lint="${escAttr(pathValue)}" ${loading ? 'disabled' : ''}>${loading ? '검사 중' : 'Lint 실행'}</button>
        </div>
        ${findings.length ? `<div class="wiki-lint-findings">${findings.map((finding, index) => {
          const severity = String(finding?.severity || finding?.level || 'warning').toLowerCase();
          const message = String(finding?.message || finding?.title || finding?.code || `Finding ${index + 1}`);
          const detail = String(finding?.detail || finding?.description || finding?.path || '');
          const findingPath = String(finding?.path || finding?.targetPath || finding?.target_path || '').trim();
          return `<article class="wiki-lint-finding ${escAttr(severity)}"><div><strong>${esc(message)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}</div>${findingPath ? `<button type="button" class="secondary slim-btn" data-wiki-open-lint-finding="${escAttr(findingPath)}">문서 열기</button>` : ''}</article>`;
        }).join('')}</div>` : ''}
      </div>
    </details>
  `;
}

function renderWikiReadDetail(doc) {
  const sourceLinks = wikiDocSourceLinks(doc);
  const canEdit = canEditWikiDoc(doc);
  const canDelete = canDeleteWikiDoc(doc);
  const title = wikiPageDisplayTitle(doc);
  const sourceAction = sourceLinks.length === 1
    ? `<button type="button" class="secondary" data-wiki-open-source="${escAttr(sourceLinks[0].raw_path)}">Source 보기</button>`
    : sourceLinks.length > 1
      ? `<button type="button" class="secondary" data-wiki-open-source="${escAttr(sourceLinks[0].raw_path)}">첫 Source 보기</button>`
      : '';
  const actionsHtml = [
    canEdit ? `<button type="button" data-wiki-ai-edit="${escAttr(doc.path)}">AI로 수정</button>` : '',
    canEdit ? `<button type="button" class="secondary" data-wiki-direct-edit="${escAttr(doc.path)}" data-wiki-edit-doc="${escAttr(doc.path)}">직접 편집</button>` : '',
    `<button type="button" class="secondary" data-wiki-new-page="1">새 Wiki</button>`,
    renderWikiMoveControl(doc),
    sourceAction,
    canDelete ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''
  ].filter(Boolean).join('');
  return `
    <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card wiki-page-detail-card">
      <div class="wiki-page-detail-layout">
        <main class="wiki-page-main">
          <header class="wiki-page-header">
            <div class="wiki-page-title-block">
              ${renderKnowledgeMobileBackButton()}
              <div>
                <h2>${esc(title)}</h2>
                ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
              </div>
            </div>
            <div class="toolbar wrap wiki-page-header-badges">${renderWikiFreshnessBadge(doc)}${renderWikiManagementBadge(doc)}</div>
          </header>
          ${actionsHtml ? `<section class="knowledge-action-strip wiki-page-command-strip"><div class="toolbar wrap wiki-page-actions">${actionsHtml}</div></section>` : ''}
          <section class="knowledge-markdown-section wiki-page-markdown-section" aria-label="Wiki 본문">
            <div class="wiki-markdown-render-host" data-wiki-markdown-doc="${escAttr(doc.path || '')}"></div>
          </section>
          ${state.wikiAiDrafts?.[doc.path] ? renderWikiChangeSetReview(state.wikiAiDrafts[doc.path], { sourcePath: wikiDocSourceLinks(doc)[0]?.raw_path || '' }) : ''}
          ${renderWikiDocContextPanel(doc)}
          ${isGeneratedWikiPath(doc.path) ? '' : `<div class="wiki-maintenance-grid">
            ${renderWikiRevisionPanel(doc)}
            ${renderWikiLintPanel(doc)}
          </div>`}
        </main>
      </div>
    </article>
  `;
}

function renderWikiDocDetail(doc, options = {}) {
  const createMode = Boolean(options.createMode);
  const rawCreateMode = Boolean(options.rawCreateMode);
  if (!doc && !createMode) {
    return `
      <div class="knowledge-empty-state">
        <p class="eyebrow">LLM WIKI</p>
        <h2>항목을 선택하세요</h2>
        <p class="panel-copy">${esc(state.knowledgeTab === 'raw' ? 'Source를 선택하거나 새 Source를 추가하세요.' : 'Wiki를 선택하거나 새 Wiki를 직접 작성하세요.')}</p>
        <div class="toolbar wrap">
          ${state.knowledgeTab === 'raw'
            ? '<button type="button" data-wiki-new-raw="1">새 Source</button>'
            : '<button type="button" data-wiki-new-page="1">새 Wiki</button>'}
        </div>
      </div>
    `;
  }
  const createDraft = createMode && !rawCreateMode && state.wikiCreateDraft && typeof state.wikiCreateDraft === 'object'
    ? state.wikiCreateDraft
    : null;
  let currentDoc = doc || createDraft || {
    layer: rawCreateMode ? 'raw' : 'wiki',
    type: rawCreateMode ? 'source' : 'concept',
    category: rawCreateMode ? '' : state.wikiCategoryFilter !== 'all' ? state.wikiCategoryFilter : 'concept',
    sort_order: rawCreateMode ? 0 : nextWikiSortOrderForCategory(state.wikiCategoryFilter !== 'all' ? state.wikiCategoryFilter : 'concept'),
    path: '',
    title: '',
    summary: '',
    tags: [],
    body_markdown: '',
    revision: 1
  };
  const editorDraft = state.wikiEditorDraftKey === wikiEditorSessionKey() && state.wikiEditorDraftPayload
    ? state.wikiEditorDraftPayload
    : null;
  if (editorDraft) {
    currentDoc = {
      ...currentDoc,
      path: editorDraft.path || currentDoc.path,
      title: editorDraft.title,
      type: editorDraft.type || currentDoc.type,
      category: editorDraft.category,
      management_mode: editorDraft.managementMode || currentDoc.management_mode,
      sort_order: editorDraft.sortOrder,
      summary: editorDraft.summary,
      tags: editorDraft.tags,
      body_markdown: editorDraft.bodyMarkdown
    };
  }
  const editable = Boolean(options.editable);
  const raw = currentDoc.layer === 'raw';
  if (!raw && !editable && !createMode) {
    return renderWikiReadDetail(currentDoc);
  }
  const canMovePath = editable && currentDoc.layer === 'wiki' && !isGeneratedWikiPath(currentDoc.path) && !isAdminWikiSystemPath(currentDoc.path);
  const canEditPath = createMode || canMovePath;
  const categoryValue = wikiPageCategory(currentDoc);
  const managementModeValue = wikiDocManagementMode(currentDoc);
  const currentPath = String(currentDoc.path || '').trim();
  const materializing = raw && !createMode && Boolean(currentPath) && String(state.wikiMaterializingPath || '') === currentPath;
  const materializedDoc = raw && !createMode ? activeMaterializedDocForRaw(currentDoc.path) : null;
  const showDocMetaFields = !raw || editable || createMode;
  const detailEyebrow = createMode ? raw ? '' : 'NEW WIKI' : raw ? '' : currentDoc.path === 'schema.md' ? 'SCHEMA' : 'WIKI';
  const detailTitle = createMode ? raw ? '새 원본' : 'Wiki 문서' : raw ? wikiSourceDisplayTitle(currentDoc) : currentDoc.title || currentDoc.path;
  const fieldsHtml = `
    ${showDocMetaFields ? `
      <div class="field-grid two">
        ${raw && createMode ? `
          <label class="field">
            <span>폴더</span>
            <select id="wikiDetailFolder">
              ${renderWikiFolderOptions('raw', state.wikiEditorDraftFolder || wikiParentFolderPathForDoc(currentDoc.path, 'raw') || 'raw')}
            </select>
          </label>
        ` : ''}
        ${raw ? '' : `
          <label class="field">
            <span>Path</span>
            <input id="wikiDetailPath" value="${escAttr(currentDoc.path || '')}" ${canEditPath ? '' : 'readonly'} placeholder="wiki/topic.md" />
          </label>
        `}
        <label class="field">
          <span>제목</span>
          <input id="wikiDetailTitle" value="${escAttr(currentDoc.title || '')}" ${editable ? '' : 'readonly'} />
        </label>
        ${raw ? '' : `
          <label class="field">
            <span>Type</span>
            <input id="wikiDetailType" value="${escAttr(currentDoc.type || wikiTypeFromPath(currentDoc.path) || 'source_summary')}" ${editable ? '' : 'readonly'} />
          </label>
          <label class="field">
            <span>카테고리</span>
            <input id="wikiDetailCategory" value="${escAttr(categoryValue)}" list="wikiCategoryOptionsList" ${editable ? '' : 'readonly'} />
            <datalist id="wikiCategoryOptionsList">
              ${renderWikiCategoryOptions(categoryValue)}
            </datalist>
          </label>
          <label class="field">
            <span>Sidebar 순서</span>
            <input id="wikiDetailSortOrder" type="number" min="0" step="1" value="${escAttr(String(wikiSortOrder(currentDoc)))}" ${editable ? '' : 'readonly'} />
          </label>
          <label class="field">
            <span>관리 방식</span>
            <select id="wikiDetailManagementMode" ${editable ? '' : 'disabled'}>
              <option value="llm_managed" ${managementModeValue === 'llm_managed' ? 'selected' : ''}>LLM 관리</option>
              <option value="human_curated" ${managementModeValue === 'human_curated' ? 'selected' : ''}>사람 관리</option>
              <option value="hybrid" ${managementModeValue === 'hybrid' ? 'selected' : ''}>혼합 관리</option>
            </select>
          </label>
        `}
        <label class="field">
          <span>태그</span>
          <input id="wikiDetailTags" value="${escAttr(Array.isArray(currentDoc.tags) ? currentDoc.tags.join(', ') : '')}" ${editable ? '' : 'readonly'} />
        </label>
      </div>
      <label class="field">
        <span>요약</span>
        <input id="wikiDetailSummary" value="${escAttr(currentDoc.summary || '')}" ${editable ? '' : 'readonly'} />
      </label>
    ` : ''}
    ${currentDoc.path === 'schema.md' ? renderWikiRevisionPanel(currentDoc) : ''}
    ${!raw && editable ? `
      <aside class="wiki-human-edit-notice" data-wiki-human-edit-notice>
        <strong>직접 편집</strong>
        <span>저장된 claim/evidence와 Source 연결은 유지됩니다. 사실을 바꾸는 편집이라면 Source도 함께 갱신하고 관리 방식을 혼합 관리로 두는 것을 권장합니다.</span>
      </aside>
    ` : ''}
    ${renderWikiDocBody(currentDoc, { editable })}
  `;
  const sourceSplit = raw && !createMode && (materializing || materializedDoc);
  const rawReadMode = raw && !editable && !createMode;
  const rawReadLayoutHtml = rawReadMode && !sourceSplit
    ? `
      <div class="wiki-source-body-content">
        ${renderWikiSourceReadHeader(currentDoc)}
        ${renderWikiDocActionStrip(currentDoc, { editable, createMode })}
        ${renderWikiRevisionPanel(currentDoc)}
        ${fieldsHtml}
      </div>
    `
    : '';
  const bodyContentHtml = sourceSplit
    ? `
      <div class="wiki-source-split-editor wiki-materialize-workflow">
        ${renderMaterializedDocEditor(materializedDoc, { materializing })}
        <details class="wiki-source-reference-details">
          <summary>
            <span>
              <strong>원본 보기</strong>
              <small>${esc(wikiSourceDisplayTitle(currentDoc))}</small>
            </span>
            <span class="pill subtle">Source</span>
          </summary>
          <section class="wiki-source-editor-pane">
            ${renderWikiRevisionPanel(currentDoc)}
            ${fieldsHtml}
          </section>
        </details>
      </div>
    `
    : rawReadLayoutHtml || `${fieldsHtml}${createMode || raw ? '' : renderWikiDocRelations(currentDoc)}`;
  const detailBodyHtml = bodyContentHtml;
  return `
    <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card ${rawReadMode ? 'wiki-raw-detail-card' : ''} ${sourceSplit ? 'wiki-materialize-detail-card' : ''}">
      <div class="knowledge-detail-frame">
        <div class="knowledge-detail-scroll">
          ${rawReadMode ? '' : `<div class="knowledge-detail-topbar">
              ${renderKnowledgeMobileBackButton()}
              ${raw ? '' : `<span class="pill subtle">${esc(currentDoc.type || 'wiki')}</span>`}
              ${raw ? '' : `<span class="pill subtle">${esc(createMode ? 'new page' : currentDoc.path || '')}</span>`}
            </div>`}
          ${
            rawReadMode
              ? ''
              : `
                <div class="knowledge-editor-head">
                  <div>
                    ${detailEyebrow ? `<p class="eyebrow">${esc(detailEyebrow)}</p>` : ''}
                    <h2>${esc(detailTitle)}</h2>
                  </div>
                </div>
              `
          }
          ${raw ? '' : `
            <div class="knowledge-detail-meta-row">
              ${renderWikiFreshnessBadge(currentDoc)}
              ${renderWikiManagementBadge(currentDoc)}
              <span class="knowledge-meta-pill">${esc(currentDoc.layer || '-')}</span>
              <span class="knowledge-meta-pill">${esc(currentDoc.type || '-')}</span>
              <span class="knowledge-meta-pill">${esc(categoryValue)}</span>
              <span class="knowledge-meta-pill">${esc(`order ${wikiSortOrder(currentDoc)}`)}</span>
              <span class="knowledge-meta-pill">${esc(`revision ${currentDoc.revision || currentDoc.source_revision || 1}`)}</span>
              <span class="knowledge-meta-pill">${esc(createMode ? 'new' : safeDateLabel(currentDoc.updated_at))}</span>
            </div>
          `}
          ${rawReadMode && !sourceSplit ? '' : !raw && (editable || createMode) ? '' : renderWikiDocActionStrip(currentDoc, { editable, createMode })}
          ${detailBodyHtml}
        </div>
        ${rawReadMode ? '' : `<div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions">
          ${
            createMode
              ? raw
                ? '<button type="button" data-wiki-create-raw="1">원본 저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
                : '<button type="button" data-wiki-create-doc="1">Wiki 저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
              : editable
                ? `<button type="button" data-wiki-save-doc="${escAttr(currentDoc.path)}">저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>`
                : canEditWikiDoc(currentDoc)
                  ? `<button type="button" data-wiki-edit-doc="${escAttr(currentDoc.path)}">수정</button>`
                  : ''
          }
          ${!createMode && raw && !editable ? `<button type="button" data-wiki-materialize="${escAttr(currentDoc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM Wiki 생성 중' : 'LLM으로 Wiki 생성'}</button><button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(currentDoc.path)}">Wiki 변경안 만들기</button>` : ''}
          ${!createMode && canDeleteWikiDoc(currentDoc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(currentDoc.path)}">삭제</button>` : ''}
        </div>`}
      </div>
    </article>
  `;
}

function renderWikiDocRelations(doc) {
  const links = Array.isArray(doc?.links) && doc.links.length
    ? doc.links.map((link) => ({ target: link.target_path, label: link.link_text }))
    : wikiExtractLinks(doc?.body_markdown || '');
  const backlinks = Array.isArray(doc?.backlinks) && doc.backlinks.length
    ? doc.backlinks.map((link) => ({ path: link.from_path || link.from_doc_id, title: link.from_title || link.from_path || link.from_doc_id }))
    : wikiDocs().filter((row) =>
      wikiExtractLinks(row.body_markdown || '').some((link) => link.target === doc.path)
    );
  if (!links.length && !backlinks.length) return '';
  return `
    <details class="knowledge-advanced-details-panel" open>
      <summary>링크와 백링크</summary>
      <div class="knowledge-advanced-grid">
        <article class="knowledge-advanced-fact">
          <span>Outlinks</span>
          <strong>${esc(String(links.length))}</strong>
        </article>
        <article class="knowledge-advanced-fact">
          <span>Backlinks</span>
          <strong>${esc(String(backlinks.length))}</strong>
        </article>
      </div>
      <div class="toolbar wrap">
        ${links.map((link) => `<span class="pill subtle">[[${esc(link.target)}]]</span>`).join('')}
        ${backlinks.map((row) => `<span class="pill subtle">from ${esc(row.path)}</span>`).join('')}
      </div>
    </details>
  `;
}

function wikiDetailFormPayload() {
  const sortRaw = Number(document.getElementById('wikiDetailSortOrder')?.value || 0);
  const title = document.getElementById('wikiDetailTitle')?.value?.trim() || '';
  const rawFolder = document.getElementById('wikiDetailFolder')?.value?.trim() || '';
  const generatedRawPath = rawFolder
    ? `${rawFolder.replace(/\/+$/g, '')}/${slugifyClient(title || 'source')}.md`
    : '';
  return {
    path: document.getElementById('wikiDetailPath')?.value?.trim() || generatedRawPath,
    title,
    type: document.getElementById('wikiDetailType')?.value?.trim() || '',
    category: document.getElementById('wikiDetailCategory')?.value?.trim() || '',
    managementMode: document.getElementById('wikiDetailManagementMode')?.value || 'human_curated',
    sortOrder: Number.isFinite(sortRaw) ? Math.max(0, Math.floor(sortRaw)) : 0,
    summary: document.getElementById('wikiDetailSummary')?.value || '',
    tags: parseTags(document.getElementById('wikiDetailTags')?.value || ''),
    bodyMarkdown: document.getElementById('wikiDetailBody')?.value || ''
  };
}

function wikiTypeFromPath(pathValue) {
  const pathText = String(pathValue || '').trim();
  if (pathText.startsWith('wiki/queries/')) return 'query';
  if (pathText.startsWith('wiki/concepts/')) return 'concept';
  if (pathText.startsWith('wiki/sources/')) return 'source_summary';
  if (pathText.startsWith('wiki/guides/')) return 'guide';
  if (pathText.startsWith('wiki/references/')) return 'reference';
  if (pathText.startsWith('wiki/decisions/')) return 'decision';
  if (pathText.startsWith('wiki/research/')) return 'research';
  return 'source_summary';
}

function wikiImportFolderName(folderPath) {
  const parts = String(folderPath || '').replaceAll('\\', '/').replace(/\/+$/g, '').split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

function wikiImportDefaultTargetPath() {
  const folderName = wikiImportFolderName(state.wikiImportFolderPath);
  return folderName ? `wiki/${folderName}` : 'wiki/imports';
}

function renderWikiImportStatusHtml(job) {
  if (!job) return '';
  const status = String(job.status || 'running');
  const live = !TERMINAL_JOB_STATUSES.has(status);
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const progressText = formatWikiImportProgress(job);
  const statsText = summarizeWikiImportStats(job.stats || result?.stats);
  const baseWikiPath = String(result?.baseWikiPath || job?.meta?.base_wiki_path || '').trim();
  const currentSource = String(job?.meta?.current_source_path || '').trim();
  const currentWikiPath = String(job?.meta?.current_wiki_path || '').trim();
  const skippedCount = Number(result?.skipped?.length || job?.stats?.skipped || 0);
  const errorText = job.error ? wikiImportErrorMessage(job.error) : '';
  return `
    <div class="wiki-import-status">
      <div class="job-meta">${esc(wikiImportStatusLabel(job))}</div>
      ${live ? '<div class="job-meta">백그라운드에서 진행 중입니다.</div>' : ''}
      ${progressText ? `<div class="wiki-import-progress-line">${esc(progressText)}</div>` : ''}
      ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
      ${baseWikiPath ? `<div class="job-meta">${esc(`target=${baseWikiPath}`)}</div>` : ''}
      ${currentWikiPath ? `<div class="job-meta">${esc(`current=${currentWikiPath}`)}</div>` : ''}
      ${currentSource && !currentWikiPath ? `<div class="job-meta">${esc(`current=${currentSource}`)}</div>` : ''}
      ${skippedCount > 0 ? `<div class="notice warning">${esc(`${skippedCount}개 파일을 건너뜀`)}</div>` : ''}
      ${errorText ? `<div class="job-error">${esc(errorText)}</div>` : ''}
    </div>
  `;
}

function renderWikiImportStatusPillHtml(job) {
  if (!job) return '';
  const status = String(job.status || 'running');
  return `<span class="pill ${jobTone(status)}">${esc(wikiImportStatusLabel(job))}</span>`;
}

function renderWikiImportActionsHtml(activeJob) {
  const running = Boolean(activeJob);
  return `
    <button type="button" data-wiki-import-run ${running ? 'disabled' : ''}>가져오기</button>
    ${running ? `<button type="button" class="danger" data-job-cancel="${escAttr(activeJob.job_id)}">취소</button>` : ''}
  `;
}

function syncWikiImportControlsState() {
  const activeJob = activeWikiImportJob();
  const running = Boolean(activeJob);
  const targetMode = document.getElementById('wikiImportTargetMode')?.value || state.wikiImportTargetMode || 'folder_name';
  const fields = [
    ['wikiImportFolderPath', running],
    ['wikiImportTargetMode', running],
    ['wikiImportTargetPath', running || targetMode !== 'custom'],
    ['wikiImportConflictPolicy', running]
  ];
  for (const [id, disabled] of fields) {
    const el = document.getElementById(id);
    if (el) el.disabled = Boolean(disabled);
  }
  const pickButton = document.querySelector('[data-wiki-import-pick-folder]');
  if (pickButton) pickButton.disabled = running;
  const actions = document.getElementById('wikiImportActionsMount');
  if (actions) actions.innerHTML = renderWikiImportActionsHtml(activeJob);
}

function renderWikiImportStatus() {
  const mount = document.getElementById('wikiImportStatusMount');
  const pillMount = document.getElementById('wikiImportStatusPillMount');
  const job = currentWikiImportPanelJob();
  if (mount) mount.innerHTML = renderWikiImportStatusHtml(job);
  if (pillMount) pillMount.innerHTML = renderWikiImportStatusPillHtml(job);
  syncWikiImportControlsState();
}

function renderKbZipStatusHtml(job) {
  if (!job) return '';
  const status = String(job.status || 'running');
  const live = !TERMINAL_JOB_STATUSES.has(status);
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const progressText = formatWikiKbImportProgress(job);
  const statsText = summarizeWikiKbImportStats(job.stats || result?.stats);
  const currentPath = String(job?.meta?.current_path || '').trim();
  const errorText = job.error ? wikiKbImportErrorMessage(job.error) : '';
  return `
    <div class="wiki-import-status">
      <div class="job-meta">${esc(wikiKbImportStatusLabel(job))}</div>
      ${live ? '<div class="job-meta">백그라운드에서 진행 중입니다.</div>' : ''}
      ${progressText ? `<div class="wiki-import-progress-line">${esc(progressText)}</div>` : ''}
      ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
      ${currentPath ? `<div class="job-meta">${esc(`current=${currentPath}`)}</div>` : ''}
      ${errorText ? `<div class="job-error">${esc(errorText)}</div>` : ''}
    </div>
  `;
}

function renderKbZipStatusPillHtml(job) {
  if (!job) return '';
  const status = String(job.status || 'running');
  return `<span class="pill ${jobTone(status)}">${esc(wikiKbImportStatusLabel(job))}</span>`;
}

function renderKbZipPanel() {
  const activeJob = activeWikiKbImportJob();
  const latestJob = activeJob || latestWikiKbImportJob();
  const running = Boolean(activeJob);
  return `
    <details class="knowledge-rail-panel knowledge-library-panel knowledge-utility-drawer kb-portability-panel" ${running ? 'open' : ''}>
      <summary>
        <span>KB 가져오기·내보내기</span>
        <span id="kbZipStatusPillMount">${renderKbZipStatusPillHtml(latestJob)}</span>
      </summary>
      <div class="toolbar wrap kb-portability-actions knowledge-utility-actions">
        <button type="button" class="secondary slim-btn" data-kb-export-zip ${running ? 'disabled' : ''}>내보내기</button>
        <button type="button" class="slim-btn" data-kb-import-zip ${running ? 'disabled' : ''}>가져오기</button>
        ${running ? `<button type="button" class="danger" data-job-cancel="${escAttr(activeJob.job_id)}">취소</button>` : ''}
      </div>
      <div id="kbZipStatusMount">${renderKbZipStatusHtml(latestJob)}</div>
    </details>
  `;
}

function renderKbZipStatus() {
  const mount = document.getElementById('kbZipStatusMount');
  const pillMount = document.getElementById('kbZipStatusPillMount');
  const job = currentWikiKbImportPanelJob();
  if (mount) mount.innerHTML = renderKbZipStatusHtml(job);
  if (pillMount) pillMount.innerHTML = renderKbZipStatusPillHtml(job);
}

function renderWikiImportPanel() {
  const activeJob = activeWikiImportJob();
  const latestJob = activeJob || latestWikiImportJob();
  const running = Boolean(activeJob);
  const targetMode = String(state.wikiImportTargetMode || 'folder_name');
  const conflictPolicy = String(state.wikiImportConflictPolicy || 'skip');
  const targetPath = targetMode === 'custom'
    ? String(state.wikiImportTargetPath || '')
    : wikiImportDefaultTargetPath();
  const result = latestJob?.result && typeof latestJob.result === 'object' ? latestJob.result : null;
  const importedPaths = Array.isArray(result?.importedPaths) ? result.importedPaths.slice(0, 8) : [];
  return `
    <section class="wiki-import-panel">
      <div class="wiki-import-head">
        <div>
          <p class="eyebrow">MARKDOWN IMPORT</p>
          <h3>폴더에서 Wiki 만들기</h3>
        </div>
        <div id="wikiImportStatusPillMount">${renderWikiImportStatusPillHtml(latestJob)}</div>
      </div>
      <div class="wiki-import-grid">
        <label class="field wiki-import-folder-field">
          <span>Markdown 폴더</span>
          <div class="inline-field-row">
            <input id="wikiImportFolderPath" value="${escAttr(state.wikiImportFolderPath)}" placeholder="/path/to/markdown-folder" ${running ? 'disabled' : ''} />
            <button type="button" class="secondary" data-wiki-import-pick-folder ${running ? 'disabled' : ''}>찾기</button>
          </div>
        </label>
        <label class="field wiki-import-target-mode-field">
          <span>Wiki 위치</span>
          <select id="wikiImportTargetMode" ${running ? 'disabled' : ''}>
            <option value="folder_name" ${targetMode === 'folder_name' ? 'selected' : ''}>선택한 폴더명 사용</option>
            <option value="custom" ${targetMode === 'custom' ? 'selected' : ''}>직접 지정</option>
          </select>
        </label>
        <label class="field wiki-import-target-path-field">
          <span>대상 Wiki path</span>
          <input id="wikiImportTargetPath" value="${escAttr(targetPath)}" placeholder="wiki/imports" ${targetMode !== 'custom' || running ? 'disabled' : ''} />
        </label>
        <label class="field wiki-import-conflict-field">
          <span>충돌 처리</span>
          <select id="wikiImportConflictPolicy" ${running ? 'disabled' : ''}>
            <option value="skip" ${conflictPolicy === 'skip' ? 'selected' : ''}>기존 문서 유지</option>
            <option value="overwrite" ${conflictPolicy === 'overwrite' ? 'selected' : ''}>기존 Wiki 덮어쓰기</option>
            <option value="rename" ${conflictPolicy === 'rename' ? 'selected' : ''}>새 이름으로 가져오기</option>
          </select>
        </label>
      </div>
      <div id="wikiImportActionsMount" class="wiki-import-actions">${renderWikiImportActionsHtml(activeJob)}</div>
      <div id="wikiImportStatusMount">${renderWikiImportStatusHtml(latestJob)}</div>
      ${
        importedPaths.length
          ? `<div class="wiki-import-result-list">
              ${importedPaths.map((docPath) => `
                <button type="button" class="wiki-import-result" data-wiki-select-doc="${escAttr(docPath)}">${esc(docPath)}</button>
              `).join('')}
            </div>`
          : ''
      }
    </section>
  `;
}

function renderWikiKnowledgeWorkbench(sidebar, detail) {
  if (!WIKI_TABS.has(String(state.knowledgeTab || ''))) {
    state.knowledgeTab = 'wiki';
  }
  let activeSelectedDoc = null;

  const tabSwitch = document.querySelector('.knowledge-tab-switch');
  if (tabSwitch) {
    tabSwitch.innerHTML = renderWikiTabSwitch();
  }

  document.querySelectorAll('[data-knowledge-tab]').forEach((button) => {
    const active = button.dataset.knowledgeTab === state.knowledgeTab;
    button.classList.toggle('active', active);
    button.classList.toggle('secondary', !active);
  });

  if (state.knowledgeTab === 'raw') {
    const filterActive = wikiFilterModeActive('raw');
    if (filterActive) ensureWikiFilterDocs('raw');
    const rows = filteredWikiRawDocs();
    const selected = state.wikiEditorMode === 'createRaw' ? null : selectedWikiDocForTab('raw', rows);
    activeSelectedDoc = selected;
    sidebar.innerHTML = `
      <div class="knowledge-column-stack knowledge-library-stack wiki-source-stack ${activeWikiFolderDraft('raw') || activeWikiFolderMoveDraft('raw') ? 'has-folder-draft' : ''}">
        ${renderWikiRawToolbar()}
        ${renderWikiFolderDraftPanel('raw')}
        ${renderWikiFolderMovePanel('raw')}
        <section class="knowledge-rail-panel knowledge-library-panel wiki-source-library-panel">
          <div class="wiki-source-library-compact-head">
            <strong>원본 목록</strong>
            <span class="wiki-tree-list-tools">
              <span class="pill subtle">${esc(`${rows.length}개`)}</span>
              ${renderWikiSelectionModeToggle('raw')}
            </span>
          </div>
          <label class="field knowledge-search-field">
            <span>Raw 검색</span>
            <input id="wikiRawSearch" value="${escAttr(state.wikiRawSearchDraft)}" placeholder="제목, 내용, 태그 검색" />
          </label>
          ${wikiSelectionModeEnabled('raw') ? '<p class="wiki-selection-hint">체크박스로 여러 Source를 선택해 폴더를 이동할 수 있습니다.</p>' : ''}
        </section>
        ${renderWikiBulkMoveBar('raw')}
        <section class="knowledge-collection knowledge-list-section wiki-source-tree-section">
          <div class="wiki-structure-list">${renderWikiStructureList(rows, { layer: 'raw', filterActive })}</div>
        </section>
        ${renderKbZipPanel()}
      </div>
    `;
    if (state.wikiEditorMode === 'createRaw') {
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(null, { editable: true, createMode: true, rawCreateMode: true }));
    } else {
      const editable = state.wikiEditorMode === 'edit' && String(state.wikiEditingPath || '') === String(selected?.path || '');
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(selected, { editable }));
    }
  } else if (state.knowledgeTab === 'wiki') {
    const filterActive = wikiFilterModeActive('wiki');
    if (filterActive) ensureWikiFilterDocs('wiki');
    const rows = filteredWikiPages();
    const systemPath = String(state.wikiEditingPath || state.wikiSelectedPath || '');
    const specialEditingDoc = ['schema.md', 'index.md', 'log.md'].includes(systemPath)
      ? wikiDocByPath(systemPath)
      : null;
    const selected = specialEditingDoc || selectedWikiDocForTab('wiki', rows);
    activeSelectedDoc = selected;
    sidebar.innerHTML = `
      <div class="knowledge-column-stack knowledge-library-stack wiki-navigator-stack ${activeWikiFolderDraft('wiki') || activeWikiFolderMoveDraft('wiki') ? 'has-folder-draft' : ''}">
        <section class="knowledge-rail-panel knowledge-library-panel wiki-navigator-toolbar-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">WIKI</p>
              <h3>Wiki 탐색기</h3>
            </div>
            <div class="toolbar wrap">
              <button type="button" class="secondary" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki">새 폴더</button>
              <button type="button" data-wiki-new-page="1">새 Wiki</button>
            </div>
          </div>
        </section>
        ${renderWikiPendingChangeSetsPanel()}
        ${renderWikiFolderDraftPanel('wiki')}
        ${renderWikiFolderMovePanel('wiki')}
        <section class="knowledge-rail-panel knowledge-library-panel wiki-navigator-search-panel">
          <div class="wiki-source-library-compact-head">
            <strong>지식 구조</strong>
            <span class="wiki-tree-list-tools">
              <span class="pill subtle">${esc(`${rows.length}개`)}</span>
              ${renderWikiSelectionModeToggle('wiki')}
            </span>
          </div>
          <label class="field knowledge-search-field">
            <span>Wiki 검색</span>
            <input id="wikiDocSearch" value="${escAttr(state.wikiDocSearchDraft)}" placeholder="Wiki 제목, 본문, 태그 검색" />
          </label>
          ${wikiSelectionModeEnabled('wiki') ? '<p class="wiki-selection-hint">체크박스로 여러 Wiki를 선택해 이동하거나 삭제할 수 있습니다.</p>' : ''}
          ${renderWikiNavigatorFilters(rows)}
        </section>
        ${renderWikiBulkMoveBar('wiki')}
        <section class="knowledge-collection knowledge-list-section wiki-navigator-tree-section">
          <div class="wiki-structure-list">${renderWikiStructureList(rows, {
            layer: 'wiki',
            filterActive
          })}</div>
        </section>
        ${renderWikiSystemMaintenancePanel()}
        ${renderKbZipPanel()}
      </div>
    `;
    if (state.wikiEditorMode === 'import') {
      setKnowledgeDetailHtml(detail, renderWikiImportPanel());
    } else if (state.wikiEditorMode === 'create') {
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(null, { editable: true, createMode: true }));
    } else {
      const editable = state.wikiEditorMode === 'edit' && String(state.wikiEditingPath || '') === String(selected?.path || '');
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(selected, { editable }));
    }
  }

  const stageBody = document.querySelector('.knowledge-stage-body');
  if (stageBody) {
    stageBody.dataset.mobilePane = currentKnowledgeMobilePane(Boolean(activeSelectedDoc));
  }
}

function renderKnowledgeWorkbench() {
  const sidebar = document.getElementById('knowledgeSidebar');
  const detail = document.getElementById('knowledgeDetail');
  if (!sidebar || !detail) return;
  const listScrollSnapshot = captureKnowledgeListScroll();
  if (!WIKI_TABS.has(String(state.knowledgeTab || ''))) {
    state.knowledgeTab = 'raw';
  }
  renderWikiKnowledgeWorkbench(sidebar, detail);
  restoreKnowledgeListScroll(listScrollSnapshot);
  captureWikiEditorBaseline();
}

function renderOpsSummary() {
  const el = document.getElementById('opsSummary');
  if (!el) return;

  const active = activeJobCount();
  const failed = state.jobs.filter((job) => String(job.status || '') === 'failed').length;
  const completed = state.jobs.filter((job) => String(job.status || '') === 'completed').length;
  const threads = state.threads.length || (state.messages.length ? 1 : 0);

  el.innerHTML = [
    metricCardHtml('Active Jobs', formatNumber(active), '현재 진행 중 작업', active > 0 ? 'good' : ''),
    metricCardHtml('Completed', formatNumber(completed), '완료된 작업', ''),
    metricCardHtml('Failed', formatNumber(failed), '오류 또는 실패', failed > 0 ? 'warning' : ''),
    metricCardHtml('History Store', state.historyMeta?.mode || state.status?.historyStoreMode || '-', `${formatNumber(threads)}개 thread`, '')
  ].join('');
  renderSidebarSummary();
  renderAdminOverview();
}

function jobTone(status) {
  const value = String(status || 'queued');
  if (value === 'failed') return 'danger';
  if (value === 'completed') return 'good';
  if (value === 'canceled') return 'muted';
  return 'warning';
}

function renderJobs() {
  const list = document.getElementById('jobsList');
  const countPill = document.getElementById('jobCountPill');
  if (!list) return;

  const rows = filteredJobs();
  if (countPill) {
    countPill.textContent = state.jobFilter === 'all' ? `${rows.length}건` : `${rows.length}건 표시`;
  }

  if (!rows.length) {
    list.innerHTML = '<p class="empty-note">작업 내역이 없습니다.</p>';
    return;
  }

  list.innerHTML = rows
    .map((job) => {
      const status = String(job.status || 'queued');
      const tone = jobTone(status);
      const phase = String(job.phase || '').trim();
      const progressText = formatJobProgress(job.progress);
      const statsText = summarizeJobStats(job.stats);
      const lastTrace = job.meta?.last_trace && typeof job.meta.last_trace === 'object' ? job.meta.last_trace : null;
      const currentSource = String(job.meta?.current_source_uri || lastTrace?.source_uri || '').trim();
      const summary = Object.entries(job.payload || {})
        .map(([key, value]) => `${key}=${value}`)
        .join(' · ');
      const canCancel = !TERMINAL_JOB_STATUSES.has(status);
      return `
        <article class="job-card ${tone}">
          <div class="job-head">
            <div>
              <strong>${esc(job.kind || 'job')}</strong>
              <div class="job-sub">${esc(job.job_id || '-')}</div>
            </div>
            <span class="pill ${tone}">${esc(status)}</span>
          </div>
          <div class="job-meta">${esc(formatTime(job.created_at))} · ${esc(summary || 'payload 없음')}</div>
          ${
            phase || progressText
              ? `<div class="job-meta">${esc([phase ? `phase=${phase}` : '', progressText].filter(Boolean).join(' · '))}</div>`
              : ''
          }
          ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
          ${currentSource ? `<div class="job-meta">${esc(`current=${currentSource}`)}</div>` : ''}
          ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
          ${job.result ? `<details class="details-block"><summary>결과</summary><pre>${esc(JSON.stringify(job.result, null, 2))}</pre></details>` : ''}
          ${Array.isArray(job.history) && job.history.length > 0 ? `<details class="details-block"><summary>상태 이력</summary><pre>${esc(JSON.stringify(job.history, null, 2))}</pre></details>` : ''}
          ${canCancel ? `<div class="toolbar"><button type="button" class="danger" data-job-cancel="${esc(job.job_id)}">이 작업 취소</button></div>` : ''}
        </article>
      `;
    })
    .join('');
}

function syncChatControls() {
  state.agenticEnabled = false;
  setValue('workspaceModelSelect', state.model);
  setChecked('sessionRagEnabled', state.ragEnabled);
  setChecked('sessionStream', state.stream);
  setValue('sessionDocTopK', state.docTopK);
  setValue('sessionDocTopKRange', state.docTopK);
  renderModelSelect();
  renderSessionPresetButtons();
  renderWorkspaceTuningUi();
  syncChatComposerState();
}

function syncConfigForm() {
  const cfg = currentConfig();
  if (!cfg.provider) return;
  const apiPaths = adminApiPaths(cfg);

  setValue('adminBaseUrl', cfg.upstream?.baseUrl || '');
  setValue('adminProviderModelsPath', apiPaths.providerModelsPath);
  setValue('adminProviderChatCompletionsPath', apiPaths.providerChatCompletionsPath);
  setValue('adminProviderWikiDocsPath', apiPaths.providerWikiDocsPath);
  setValue('adminProviderWikiQueryPath', apiPaths.providerWikiQueryPath);
  setValue('adminUpstreamModelCatalogPath', apiPaths.upstreamModelCatalogPath);
  setValue('adminUpstreamChatCompletionsPath', apiPaths.upstreamChatCompletionsPath);
  setValue('adminUpstreamTimeoutMs', cfg.provider?.upstreamTimeoutMs || 900000);

  setChecked('adminRagEnabledDefault', cfg.rag?.enabledDefault ?? true);
  setChecked('adminRagMcpSearchEnabled', cfg.rag?.mcpSearchEnabled ?? true);
  setValue('adminDocTopKDefault', cfg.rag?.docTopKDefault || 20);
  setValue('adminContextMaxCharsTotal', cfg.rag?.contextMaxCharsTotal || 64000);
  setValue('adminContextDocsMaxChars', cfg.rag?.contextDocsMaxChars || 52000);
  setValue('adminUpstreamMaxBytes', cfg.rag?.upstreamMaxBytes || DEFAULT_UPSTREAM_MAX_BYTES);
  setChecked('adminReversePacking', cfg.rag?.reversePacking ?? true);
  setChecked('adminWikiSemanticSearchEnabled', cfg.wiki?.semanticSearchEnabled !== false);
  setChecked('adminWikiIncludeNeedsRefreshInRag', cfg.wiki?.includeNeedsRefreshInRag === true);
  setValue('adminWikiSemanticScoreThreshold', cfg.wiki?.semanticScoreThreshold ?? 0.7);
  setValue('adminWikiEmbeddingTimeoutMs', cfg.wiki?.embeddingTimeoutMs || 60000);
  setValue('adminWikiRerankCandidateLimit', cfg.wiki?.rerankCandidateLimit || 24);
  setValue('adminWikiRerankBatchSize', cfg.wiki?.rerankBatchSize || 8);
  setValue('adminWikiRerankMaxLength', cfg.wiki?.rerankMaxLength || 512);
  setValue('adminWikiRerankTimeoutMs', cfg.wiki?.rerankTimeoutMs || 20000);
  setValue('adminWikiRerankScoreWeight', cfg.wiki?.rerankScoreWeight ?? 0.8);

  setValue('adminLogLevel', cfg.logging?.level || 'INFO');
  setValue('adminLogRotateMaxBytes', bytesToAdminMegabytes(cfg.logging?.rotateMaxBytes, 20 * BYTES_PER_MB));
  setValue('adminLogRotateMaxFiles', cfg.logging?.rotateMaxFiles || 5);
  setValue('adminAgenticToolOutputMaxBytes', cfg.agentic?.toolOutput?.maxBytes || 100000);
  setValue('adminAgenticToolPersistOverBytes', cfg.agentic?.toolOutput?.persistOverBytes || 60000);
  setValue('adminAgenticApprovalMode', cfg.agentic?.approvals?.mode || 'manual');
  setValue('adminAgenticApprovalTimeoutMs', cfg.agentic?.approvals?.timeoutMs || 300000);
  setChecked('adminAgenticAlwaysAllow', cfg.agentic?.approvals?.alwaysAllow === true);
  setValue('adminAgenticTerminalBackend', cfg.agentic?.terminal?.backend || 'local');
  setValue('adminAgenticTerminalTimeoutMs', cfg.agentic?.terminal?.defaultTimeoutMs || 300000);
  setValue('adminAgenticPythonPath', cfg.agentic?.codeExecution?.pythonPath || '');
  setValue('adminAgenticCodeMode', cfg.agentic?.codeExecution?.mode || 'project');
  setChecked('adminAgenticSkillManageEnabled', cfg.agentic?.skills?.skillManageEnabled !== false);
  setValue('adminAgenticSkillGuardMode', cfg.agentic?.skills?.guardMode || 'strict');
  setValue('adminAgenticMcpJson', adminAgenticMcpJson(cfg.agentic || {}));
  renderAdminMcpPanel();
  renderAdminUi();
  renderAdminModelCatalog();
  renderAdminOverview();
}

function readConfigForm() {
  const cfg = currentConfig();
  cfg.provider = cfg.provider || {};
  cfg.rag = cfg.rag || {};
  cfg.upstream = cfg.upstream || {};
  cfg.apiPaths = cfg.apiPaths || {};
  cfg.wiki = cfg.wiki || {};
  cfg.logging = cfg.logging || {};
  cfg.agentic = cfg.agentic || {};
  cfg.agentic.toolOutput = cfg.agentic.toolOutput || {};
  cfg.agentic.approvals = cfg.agentic.approvals || {};
  cfg.agentic.terminal = cfg.agentic.terminal || {};
  cfg.agentic.codeExecution = cfg.agentic.codeExecution || {};
  cfg.agentic.skills = cfg.agentic.skills || {};

  cfg.upstream.baseUrl = document.getElementById('adminBaseUrl').value.trim();
  cfg.apiPaths.providerModelsPath = readAdminApiPath('adminProviderModelsPath', 'providerModelsPath');
  cfg.apiPaths.providerChatCompletionsPath = readAdminApiPath('adminProviderChatCompletionsPath', 'providerChatCompletionsPath');
  cfg.apiPaths.providerWikiDocsPath = readAdminApiPath('adminProviderWikiDocsPath', 'providerWikiDocsPath');
  cfg.apiPaths.providerWikiQueryPath = readAdminApiPath('adminProviderWikiQueryPath', 'providerWikiQueryPath');
  cfg.apiPaths.upstreamModelCatalogPath = readAdminApiPath('adminUpstreamModelCatalogPath', 'upstreamModelCatalogPath');
  cfg.apiPaths.upstreamChatCompletionsPath = readAdminApiPath('adminUpstreamChatCompletionsPath', 'upstreamChatCompletionsPath');
  cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
  cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
  cfg.upstream.modelMeta = normalizeStoredModelMeta(findAdminModelRecord(cfg.upstream.model));

  cfg.provider.upstreamTimeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 900000);

  cfg.rag.enabledDefault = Boolean(document.getElementById('adminRagEnabledDefault').checked);
  cfg.rag.mcpSearchEnabled = Boolean(document.getElementById('adminRagMcpSearchEnabled')?.checked);
  cfg.rag.docTopKDefault = ensurePositiveInt(document.getElementById('adminDocTopKDefault').value, '통합 근거 Top-K', 20);
  cfg.rag.contextMaxCharsTotal = ensurePositiveInt(document.getElementById('adminContextMaxCharsTotal').value, '총 컨텍스트 예산', 64000);
  cfg.rag.contextDocsMaxChars = ensurePositiveInt(document.getElementById('adminContextDocsMaxChars').value, '문서 컨텍스트 예산', 52000);
  if (cfg.rag.contextDocsMaxChars > cfg.rag.contextMaxCharsTotal) {
    cfg.rag.contextDocsMaxChars = cfg.rag.contextMaxCharsTotal;
  }
  cfg.rag.upstreamMaxBytes = ensurePositiveInt(
    document.getElementById('adminUpstreamMaxBytes').value,
    'Upstream max',
    DEFAULT_UPSTREAM_MAX_BYTES,
    MIN_UPSTREAM_MAX_BYTES
  );
  cfg.rag.reversePacking = Boolean(document.getElementById('adminReversePacking').checked);
  cfg.wiki.semanticSearchEnabled = true;
  cfg.wiki.includeNeedsRefreshInRag = Boolean(document.getElementById('adminWikiIncludeNeedsRefreshInRag')?.checked);
  cfg.wiki.semanticScoreThreshold = ensureUnitNumber(document.getElementById('adminWikiSemanticScoreThreshold').value, 'Semantic Score Cutoff', 0.7);
  cfg.wiki.embeddingProvider = 'local_transformers';
  cfg.wiki.embeddingModel = 'intfloat/multilingual-e5-small';
  cfg.wiki.embeddingDimensions = 384;
  cfg.wiki.embeddingDevice = 'auto';
  cfg.wiki.embeddingDtype = 'q8';
  cfg.wiki.embeddingBaseUrl = '';
  cfg.wiki.embeddingTokenEnv = 'UPSTREAM_BEARER_TOKEN';
  cfg.wiki.embeddingTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiEmbeddingTimeoutMs').value, 'Embedding Timeout', 60000, 1000);
  cfg.wiki.rerankProvider = 'local_transformers';
  cfg.wiki.rerankModel = 'onnx-community/gte-multilingual-reranker-base';
  cfg.wiki.rerankCandidateLimit = ensurePositiveInt(document.getElementById('adminWikiRerankCandidateLimit').value, 'Rerank Candidates', 24);
  cfg.wiki.rerankBatchSize = ensurePositiveInt(document.getElementById('adminWikiRerankBatchSize').value, 'Rerank Batch', 8);
  cfg.wiki.rerankMaxLength = ensurePositiveInt(document.getElementById('adminWikiRerankMaxLength').value, 'Rerank Max Tokens', 512, 64);
  cfg.wiki.rerankTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiRerankTimeoutMs').value, 'Rerank Timeout', 20000, 1000);
  cfg.wiki.rerankScoreWeight = Number(document.getElementById('adminWikiRerankScoreWeight').value || 0.8);
  cfg.wiki.rerankAllowRemoteModels = false;
  cfg.wiki.rerankDtype = 'q8';

  cfg.logging.level = document.getElementById('adminLogLevel').value;
  cfg.logging.rotateMaxBytes = ensureMegabytesToBytes(document.getElementById('adminLogRotateMaxBytes').value, 'Rotate Max Size', 20 * BYTES_PER_MB);
  cfg.logging.rotateMaxFiles = ensurePositiveInt(document.getElementById('adminLogRotateMaxFiles').value, 'Rotate Max Files', 5);
  if (document.getElementById('adminAgenticToolOutputMaxBytes')) {
    cfg.agentic.toolOutput.maxBytes = ensurePositiveInt(document.getElementById('adminAgenticToolOutputMaxBytes').value, 'Tool output max bytes', 100000, 1000);
    cfg.agentic.toolOutput.persistOverBytes = ensurePositiveInt(document.getElementById('adminAgenticToolPersistOverBytes').value, 'Persist result over bytes', 60000, 1000);
    cfg.agentic.approvals.mode = document.getElementById('adminAgenticApprovalMode').value || 'manual';
    cfg.agentic.approvals.timeoutMs = ensurePositiveInt(document.getElementById('adminAgenticApprovalTimeoutMs').value, 'Approval timeout', 300000, 1000);
    cfg.agentic.approvals.alwaysAllow = Boolean(document.getElementById('adminAgenticAlwaysAllow')?.checked);
    cfg.agentic.terminal.backend = document.getElementById('adminAgenticTerminalBackend').value || 'local';
    cfg.agentic.terminal.defaultTimeoutMs = ensurePositiveInt(document.getElementById('adminAgenticTerminalTimeoutMs').value, 'Terminal timeout', 300000, 1000);
    cfg.agentic.codeExecution.runtime = 'python';
    cfg.agentic.codeExecution.pythonPath = document.getElementById('adminAgenticPythonPath').value.trim();
    cfg.agentic.codeExecution.mode = document.getElementById('adminAgenticCodeMode').value || 'project';
    cfg.agentic.skills.skillManageEnabled = Boolean(document.getElementById('adminAgenticSkillManageEnabled').checked);
    cfg.agentic.skills.guardMode = document.getElementById('adminAgenticSkillGuardMode').value || 'strict';
    const mcpEditor = document.getElementById('adminAgenticMcpJson');
    if (mcpEditor) {
      try {
        cfg.agentic.mcp = JSON.parse(String(mcpEditor.value || '{}'));
      } catch (err) {
        throw new Error(`MCP JSON 파싱 실패: ${err.message}`);
      }
    }
  }

  if (Object.prototype.hasOwnProperty.call(cfg.upstream, 'token')) {
    delete cfg.upstream.token;
  }

  return cfg;
}

function buildPayload(messages, clientRequestId = '', attachments = [], requestContext = {}) {
  const payloadMessages = Array.isArray(messages) ? messages : [];
  const policyMessages = String(workspaceAnswerPolicyMessage?.content || '').trim()
    ? [workspaceAnswerPolicyMessage]
    : [];
  const attachmentMetadata = chatAttachmentMetadataList(attachments);
  const context = requestContext && typeof requestContext === 'object' ? requestContext : {};
  const threadId = String(context.threadId || state.threadId || '').trim();
  return {
    model: String(context.model || state.model || '').trim() || fallbackModelId(),
    messages: [...policyMessages, ...payloadMessages],
    stream: Object.prototype.hasOwnProperty.call(context, 'stream') ? Boolean(context.stream) : Boolean(state.stream),
    max_tokens: WORKSPACE_CHAT_MAX_TOKENS,
    metadata: {
      rag: {
        enabled: Boolean((Object.prototype.hasOwnProperty.call(context, 'ragEnabled') ? context.ragEnabled : state.ragEnabled) && !attachmentMetadata.length),
        doc_top_k: Number(Object.prototype.hasOwnProperty.call(context, 'docTopK') ? context.docTopK : state.docTopK)
      },
      thread_id: threadId,
      ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {}),
      ...(clientRequestId ? { client_request_id: clientRequestId } : {})
    }
  };
}

function estimateJsonPayloadBytes(value) {
  try {
    const json = JSON.stringify(value);
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

async function prepareRagPayloadForSend(payload) {
  const metadata = payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : {};
  const rag = metadata.rag && typeof metadata.rag === 'object' ? metadata.rag : {};
  if (!rag.enabled || rag.applied === true) {
    return payload;
  }
  if (typeof window.appApi.prepareRagChat !== 'function') {
    return payload;
  }
  const docTopK = Number(rag.doc_top_k || 0);
  if (Number.isFinite(docTopK) && docTopK > PREPARED_RAG_PAYLOAD_DOC_TOP_K_LIMIT) {
    return payload;
  }

  const prepared = await window.appApi.prepareRagChat(payload);
  if (!prepared || prepared.skipped) {
    return payload;
  }

  const ragTrace = prepared.ragTrace && typeof prepared.ragTrace === 'object' ? prepared.ragTrace : {};
  if (ragTrace && Object.keys(ragTrace).length > 0) {
    applyRagTraceToDebug(ragTrace);
  }

  const preparedPayload = {
    ...payload,
    messages: Array.isArray(prepared.messages) ? prepared.messages : payload.messages,
    metadata: {
      ...metadata,
      rag: {
        ...rag,
        applied: true
      },
      ...(Object.keys(ragTrace).length > 0 ? { rag_trace: ragTrace } : {})
    }
  };
  if (estimateJsonPayloadBytes(preparedPayload) > PREPARED_RAG_PAYLOAD_BODY_SOFT_LIMIT_BYTES) {
    showChatNotice('Prepared integrated RAG payload is large. Sending through provider-side RAG assembly...', 'warning');
    return {
      ...payload,
      metadata: {
        ...metadata,
        rag: {
          ...rag,
          prepare_skipped: true,
          prepare_skip_reason: 'prepared_payload_too_large'
        }
      }
    };
  }

  state.ragSearching = false;
  renderStatusSummary();
  showChatNotice('Wiki RAG ready. Sending request...', 'neutral');

  return preparedPayload;
}

async function submitChatWithCompactionFallback(text, streamRequestId, clientRequestId, attachments = [], requestContext = {}, historyMessages = null) {
  const attempts = buildChatAttempts(text, attachments, historyMessages);
  let lastOutput = null;
  let contextCapacityError = null;
  let ragContextErrorRetryAdded = false;

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index];
    if (index > 0) {
      showChatNotice(attempt.notice, 'warning');
      await nextPaintFrame();
    }

    const payload = buildPayload(attempt.messages, clientRequestId, attachments, requestContext);
    if (contextCapacityError && payload.metadata?.rag?.enabled) {
      payload.metadata.rag = {
        ...(payload.metadata.rag || {}),
        compact_on_context_error: true,
        context_error: contextCapacityError
      };
    }
    if (streamRequestId) payload.streamRequestId = streamRequestId;

    const preparedPayload = await prepareRagPayloadForSend(payload);
    if (state.cancelingChat) {
      const abortErr = new Error('chat_aborted:renderer_canceled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const output = await window.appApi.testChat(preparedPayload);
    lastOutput = output;
    if (!isPayloadTooLargeResponse(output)) {
      return output;
    }
    contextCapacityError = parseContextCapacityError(output);
    if (
      index === attempts.length - 1 &&
      !ragContextErrorRetryAdded &&
      contextCapacityError?.available_context_tokens &&
      payload.metadata?.rag?.enabled
    ) {
      ragContextErrorRetryAdded = true;
      attempts.push({
        key: 'compact-rag',
        notice: 'context token 한도 초과로 Wiki RAG 문서를 압축해 다시 요청합니다.',
        messages: attempt.messages
      });
      continue;
    }
    if (index === attempts.length - 1) {
      return output;
    }
  }

  return lastOutput;
}

function buildModelCatalogRequestFromForm(options = {}) {
  const baseUrl = document.getElementById('adminBaseUrl')?.value?.trim() || '';
  const token = document.getElementById('upstreamToken')?.value?.trim() || '';
  return {
    baseUrl,
    token,
    profileId: currentProfileId(),
    apiPaths: buildAdminApiPathsFromForm(),
    strict: Boolean(options.strict)
  };
}

async function refreshRuntimeModels() {
  const previousModelOptions = Array.isArray(state.modelOptions) ? state.modelOptions : [];
  state.modelOptionsLoading = true;
  state.modelOptionsError = '';
  state.modelOptionsSourceUrl = '';
  renderModelSelect();
  try {
    const result = await window.appApi.listProviderModels();
    const nextModelOptions = Array.isArray(result?.models) ? result.models : [];
    state.modelOptionsSourceUrl = String(result?.sourceUrl || '').trim();
    state.modelOptionsError = String(result?.error || '').trim();
    state.modelOptions = nextModelOptions.length
      ? nextModelOptions
      : state.modelOptionsError && previousModelOptions.length
        ? previousModelOptions
        : [fallbackModelRecord()];
  } catch (err) {
    if (previousModelOptions.length) state.modelOptions = previousModelOptions;
    else state.modelOptions = [fallbackModelRecord()];
    state.modelOptionsError = err.message;
  } finally {
    state.modelOptionsLoading = false;
    renderModelSelect();
    if (state.view === 'agentic') renderAgenticView();
  }
}

async function refreshAdminModelCatalog(payload) {
  state.adminModelOptionsLoading = true;
  state.adminModelOptionsError = '';
  state.adminModelOptionsSourceUrl = '';
  renderAdminModelCatalog();
  if (payload?.strict && !String(payload.baseUrl || '').trim()) {
    state.adminModelOptions = [fallbackModelRecord()];
    state.adminModelOptionsLoading = false;
    state.adminModelOptionsError = '백엔드 URL을 입력하세요.';
    renderAdminModelCatalog();
    return;
  }
  try {
    const result = await window.appApi.listProviderModels(payload);
    state.adminModelOptions = Array.isArray(result?.models) ? result.models : [];
    state.adminModelOptionsSourceUrl = String(result?.sourceUrl || '').trim();
    state.adminModelOptionsError = String(result?.error || '').trim();
    if (!state.adminModelOptions.length) {
      state.adminModelOptions = [fallbackModelRecord()];
    }
  } catch (err) {
    state.adminModelOptions = [fallbackModelRecord()];
    state.adminModelOptionsError = err.message;
  } finally {
    state.adminModelOptionsLoading = false;
    renderAdminModelCatalog();
  }
}

async function refreshAdminSkills(options = {}) {
  if (typeof window.appApi.listAgenticSkills !== 'function') return;
  state.adminSkillsLoading = true;
  state.adminSkillsError = '';
  renderAdminSkills();
  try {
    const out = await window.appApi.listAgenticSkills();
    state.adminSkills = Array.isArray(out?.skills) ? out.skills : [];
    if (typeof window.appApi.listAgenticSkillPacks === 'function') {
      const packOut = await window.appApi.listAgenticSkillPacks();
      state.adminSkillPacks = Array.isArray(packOut?.packs) ? packOut.packs : [];
    }
    if (options.selectKey) {
      state.adminSelectedSkillKey = String(options.selectKey || '');
    }
    if (state.adminSelectedSkillKey && !adminSkillByKey(state.adminSelectedSkillKey)) {
      state.adminSelectedSkillKey = '';
      state.adminSkillEditor = null;
    }
  } catch (err) {
    state.adminSkillsError = err?.message || String(err || 'skills_load_failed');
  } finally {
    state.adminSkillsLoading = false;
    renderAdminSkills();
  }
}

async function installAdminSuperpowersSkillPack() {
  if (typeof window.appApi.installSuperpowersSkillPack !== 'function') {
    showAdminNotice('Superpowers install API is unavailable.', 'danger');
    return;
  }
  state.adminSkillPackBusy = true;
  renderAdminSkills();
  try {
    const out = await window.appApi.installSuperpowersSkillPack();
    state.adminSkillPacks = Array.isArray(out?.packs) ? out.packs : [];
    await refreshAdminSkills({ selectKey: 'pack:using-superpowers' });
    showAdminNotice(out?.updated ? 'Superpowers skill pack updated.' : 'Superpowers skill pack installed.', 'good');
  } catch (err) {
    showAdminNotice(`Superpowers install failed: ${err.message}`, 'danger');
  } finally {
    state.adminSkillPackBusy = false;
    renderAdminSkills();
  }
}

async function refreshAdminAgenticTools() {
  state.adminAgenticToolLoading = true;
  state.adminAgenticToolError = '';
  try {
    if (typeof window.appApi.getAgenticToolConfig === 'function') {
      const out = await window.appApi.getAgenticToolConfig();
      state.adminAgenticToolConfig = out?.agentic || null;
      state.adminAgenticToolDiagnostics = out?.diagnostics || null;
    }
    if (typeof window.appApi.listAgenticProcesses === 'function') {
      const out = await window.appApi.listAgenticProcesses({
        workspaceId: state.agenticWorkspaceId || ''
      });
      state.adminAgenticProcesses = Array.isArray(out?.processes) ? out.processes : [];
    }
  } catch (err) {
    state.adminAgenticToolError = err?.message || String(err || 'agentic_tools_load_failed');
  } finally {
    state.adminAgenticToolLoading = false;
    renderAdminUi();
  }
}

async function refreshAdminAgenticMcp(options = {}) {
  const force = options.force === true;
  state.adminAgenticMcpBusy = true;
  if (!force) state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const [installations, status] = await Promise.all([
      typeof window.appApi?.listAgenticMcpInstallations === 'function'
        ? window.appApi.listAgenticMcpInstallations()
        : Promise.resolve(null),
      typeof window.appApi?.getAgenticMcpStatus === 'function'
        ? window.appApi.getAgenticMcpStatus()
        : Promise.resolve(null)
    ]);
    state.adminAgenticMcpInstallations = installations;
    state.adminAgenticMcpStatus = status;
    const rows = adminMcpInstalledRows();
    if (rows.length && !rows.some((row) => row.id === state.adminAgenticMcpSelectedServerId)) {
      state.adminAgenticMcpSelectedServerId = rows[0].id;
    }
    state.adminAgenticMcpError = '';
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_refresh_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function reloadAdminAgenticMcp() {
  if (typeof window.appApi?.reloadAgenticMcp !== 'function') return;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    state.adminAgenticMcpStatus = await window.appApi.reloadAgenticMcp();
    if (typeof window.appApi?.listAgenticMcpInstallations === 'function') {
      state.adminAgenticMcpInstallations = await window.appApi.listAgenticMcpInstallations();
    }
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_reload_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function testAdminAgenticMcpServer(serverIdInput = '') {
  if (typeof window.appApi?.testAgenticMcpServer !== 'function') return;
  const serverId = String(serverIdInput || document.getElementById('adminAgenticMcpTestServerId')?.value || state.adminAgenticMcpSelectedServerId || '').trim();
  const editorText = String(document.getElementById('adminAgenticMcpJson')?.value || state.adminAgenticMcpJsonDraft || '').trim();
  let draftServer = null;
  if (editorText) {
    try {
      const parsed = JSON.parse(editorText);
      draftServer = (Array.isArray(parsed?.servers) ? parsed.servers : [])
        .find((server) => String(server?.id || server?.name || '').trim() === serverId) || null;
    } catch {
      // The status panel will surface save-time JSON parse errors; test falls back to saved config.
    }
  }
  if (!serverId) {
    state.adminAgenticMcpError = 'MCP server id를 입력하세요.';
    renderAdminMcpUi();
    return;
  }
  state.adminAgenticMcpSelectedServerId = serverId;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.testAgenticMcpServer({
      serverId,
      ...(draftServer ? { server: draftServer } : {})
    });
    state.adminAgenticMcpStatus = {
      ok: out?.ok === true,
      enabled: true,
      servers: [{
        ...(out?.server || { id: serverId, title: serverId }),
        available: out?.ok === true,
        tools: out?.tools || 0,
        resources: out?.resources || 0,
        resourceTemplates: out?.resourceTemplates || 0,
        prompts: out?.prompts || 0,
        error: out?.error || '',
        stderr: out?.stderr || ''
      }]
    };
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_test_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function installAdminAgenticMcpZip() {
  if (typeof window.appApi?.selectFile !== 'function' || typeof window.appApi?.installAgenticMcpZip !== 'function') return;
  const picked = await window.appApi.selectFile({
    title: 'Import MCP ZIP',
    buttonLabel: 'Install',
    filters: [{ name: 'MCP ZIP', extensions: ['zip'] }]
  });
  if (picked?.canceled || !picked?.path) return;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.installAgenticMcpZip({ zipPath: picked.path });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      syncChatControls();
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    if (out?.test) {
      state.adminAgenticMcpStatus = {
        ok: out.test.ok === true,
        enabled: true,
        servers: [{
          ...(out.test.server || out.server || {}),
          available: out.test.ok === true,
          tools: out.test.tools || 0,
          resources: out.test.resources || 0,
          resourceTemplates: out.test.resourceTemplates || 0,
          prompts: out.test.prompts || 0,
          error: out.test.error || '',
          stderr: out.test.stderr || ''
        }]
      };
    }
    state.adminAgenticMcpSelectedServerId = String(out?.server?.id || out?.installation?.serverId || '');
    showAdminNotice(out?.test?.ok === true ? 'MCP ZIP installed and tested.' : 'MCP ZIP installed. Test reported an issue.', out?.test?.ok === true ? 'good' : 'warning');
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_install_failed');
    showAdminNotice(`MCP ZIP install failed: ${state.adminAgenticMcpError}`, 'danger');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function setAdminAgenticMcpEnabled(enabled) {
  if (typeof window.appApi?.setAgenticMcpEnabled !== 'function') return;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.setAgenticMcpEnabled({ enabled: enabled === true });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_toggle_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function setAdminAgenticMcpServerEnabled(serverId, enabled) {
  if (typeof window.appApi?.setAgenticMcpServerEnabled !== 'function') return;
  const id = String(serverId || '').trim();
  if (!id) return;
  state.adminAgenticMcpSelectedServerId = id;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.setAgenticMcpServerEnabled({ serverId: id, enabled: enabled === true });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_server_toggle_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function removeAdminAgenticMcpServer(serverId) {
  if (typeof window.appApi?.removeAgenticMcpServer !== 'function') return;
  const id = String(serverId || '').trim();
  if (!id) return;
  const row = adminMcpRowById(id);
  const title = String(row?.title || id);
  const packageRoot = String(row?.packageRoot || '').trim();
  const confirmText = packageRoot
    ? `Remove MCP server "${title}"?\n\nThis will remove the server config and delete the managed package folder:\n${packageRoot}`
    : `Remove MCP server "${title}"?\n\nThis will remove the server config only.`;
  if (!window.confirm(confirmText)) return;
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.removeAgenticMcpServer({ serverId: id });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    if (state.adminAgenticMcpSelectedServerId === id) state.adminAgenticMcpSelectedServerId = '';
    if (out?.ok === false) {
      const cleanupPath = String(out?.packageDir || '').trim();
      const message = out?.error || (cleanupPath
        ? `MCP server config was removed, but the managed package folder remains. Path: ${cleanupPath}`
        : 'MCP server config was removed, but managed package cleanup failed.');
      await refreshAdminAgenticMcp({ force: true });
      state.adminAgenticMcpError = message;
      renderAdminMcpUi();
      showAdminNotice(message, 'danger');
      if (cleanupPath && typeof window.appApi?.openPathInExplorer === 'function') {
        try {
          await window.appApi.openPathInExplorer({ path: cleanupPath });
        } catch (openErr) {
          showAdminNotice(`Explorer open failed: ${openErr?.message || openErr}. Path: ${cleanupPath}`, 'danger');
        }
      }
      return;
    }
    showAdminNotice('MCP server removed.', 'good');
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_remove_failed');
    showAdminNotice(`MCP remove failed: ${state.adminAgenticMcpError}`, 'danger');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

function linesFromTextarea(id) {
  return String(document.getElementById(id)?.value || '')
    .split(/\r?\n/g)
    .map((line) => line.trim())
    .filter(Boolean);
}

async function saveManualAdminAgenticMcpServer() {
  if (typeof window.appApi?.saveAgenticMcpServer !== 'function') return;
  const id = String(document.getElementById('adminMcpManualId')?.value || '').trim();
  const command = String(document.getElementById('adminMcpManualCommand')?.value || '').trim();
  if (!id || !command) {
    state.adminAgenticMcpError = 'Server id와 command를 입력하세요.';
    renderAdminMcpUi();
    return;
  }
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const server = {
      id,
      title: String(document.getElementById('adminMcpManualTitle')?.value || id).trim() || id,
      enabled: true,
      type: 'stdio',
      command,
      args: linesFromTextarea('adminMcpManualArgs'),
      cwd: String(document.getElementById('adminMcpManualCwd')?.value || '').trim(),
      envFromHost: linesFromTextarea('adminMcpManualEnvFromHost'),
      autoApproveReadOnly: Boolean(document.getElementById('adminMcpManualAutoApprove')?.checked)
    };
    const out = await window.appApi.saveAgenticMcpServer({ server });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    state.adminAgenticMcpSelectedServerId = id;
    state.adminAgenticMcpManualOpen = false;
    showAdminNotice('MCP server added.', 'good');
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_save_failed');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function installAdminAgenticMcpManifest() {
  if (typeof window.appApi?.installAgenticMcpManifest !== 'function') return;
  const manifestJson = String(document.getElementById('adminMcpManifestJson')?.value || state.adminAgenticMcpManifestDraft || '').trim();
  if (!manifestJson) {
    state.adminAgenticMcpError = 'Manifest JSON을 입력하세요.';
    renderAdminMcpUi();
    return;
  }
  state.adminAgenticMcpBusy = true;
  state.adminAgenticMcpError = '';
  renderAdminMcpUi();
  try {
    const out = await window.appApi.installAgenticMcpManifest({ manifestJson });
    if (out?.configSnapshot) {
      state.configSnapshot = out.configSnapshot;
      state.adminAgenticMcpJsonDraft = '';
      state.adminAgenticMcpManifestDraft = '';
      syncConfigForm();
    }
    state.adminAgenticMcpInstallations = out?.installations || state.adminAgenticMcpInstallations;
    state.adminAgenticMcpStatus = out?.test
      ? {
          ok: out.test.ok === true,
          enabled: true,
          servers: [{
            ...(out.test.server || out.server || {}),
            available: out.test.ok === true,
            tools: out.test.tools || 0,
            resources: out.test.resources || 0,
            resourceTemplates: out.test.resourceTemplates || 0,
            prompts: out.test.prompts || 0,
            error: out.test.error || '',
            stderr: out.test.stderr || ''
          }]
        }
      : state.adminAgenticMcpStatus;
    state.adminAgenticMcpSelectedServerId = String(out?.server?.id || out?.installation?.serverId || '');
    state.adminAgenticMcpManifestOpen = false;
    showAdminNotice(out?.test?.ok === true ? 'MCP manifest installed and tested.' : 'MCP manifest installed. Test reported an issue.', out?.test?.ok === true ? 'good' : 'warning');
    await refreshAdminAgenticMcp({ force: true });
  } catch (err) {
    state.adminAgenticMcpError = err?.message || String(err || 'agentic_mcp_manifest_install_failed');
    showAdminNotice(`MCP manifest install failed: ${state.adminAgenticMcpError}`, 'danger');
  } finally {
    state.adminAgenticMcpBusy = false;
    renderAdminMcpUi();
  }
}

async function killAdminAgenticProcess(processId) {
  const id = String(processId || '').trim();
  if (!id || typeof window.appApi.killAgenticProcess !== 'function') return;
  try {
    await window.appApi.killAgenticProcess({ processId: id });
    await refreshAdminAgenticTools();
    showAdminNotice('Process kill requested.', 'good');
  } catch (err) {
    showAdminNotice(`Process kill failed: ${err.message}`, 'danger');
  }
}

async function openAdminSkill(skillKey, mode = 'view') {
  const skill = adminSkillByKey(skillKey);
  if (!skill || typeof window.appApi.getAgenticSkill !== 'function') return;
  state.adminSelectedSkillKey = skillKey;
  try {
    const out = await window.appApi.getAgenticSkill({
      name: skill.name,
      origin: skill.origin
    });
    const full = out?.skill || {};
    state.adminSkillEditor = {
      key: skillKey,
      mode: mode === 'edit' && full.editable ? 'edit' : 'view',
      name: full.name || skill.name,
      origin: full.origin || skill.origin,
      content: String(full.content || '')
    };
    renderAdminSkills();
  } catch (err) {
    showAdminNotice(`Skill load failed: ${err.message}`, 'danger');
  }
}

function beginNewAdminSkill() {
  state.adminSelectedSkillKey = '';
  state.adminSkillEditor = {
    key: '',
    mode: 'create',
    name: '',
    origin: 'user',
    content: defaultSkillTemplate()
  };
  renderAdminSkills();
}

async function saveAdminSkillEditor() {
  if (typeof window.appApi.saveAgenticSkill !== 'function') return;
  const editor = state.adminSkillEditor || {};
  const name = String(document.getElementById('adminSkillNameInput')?.value || editor.name || '').trim();
  const content = String(document.getElementById('adminSkillContentInput')?.value || editor.content || '');
  const overwrite = editor.mode === 'edit' || Boolean(document.getElementById('adminSkillOverwriteInput')?.checked);
  try {
    const out = await window.appApi.saveAgenticSkill({ name, content, overwrite });
    const key = `user:${out?.skill?.name || name}`;
    state.adminSelectedSkillKey = key;
    state.adminSkillEditor = null;
    await refreshAdminSkills({ selectKey: key });
    await openAdminSkill(key, 'view');
    showAdminNotice('Skill saved.', 'good');
  } catch (err) {
    showAdminNotice(`Skill save failed: ${err.message}`, 'danger');
  }
}

async function importAdminSkillFolder() {
  if (typeof window.appApi.selectDirectory !== 'function' || typeof window.appApi.importAgenticSkillFolder !== 'function') {
    showAdminNotice('Skill import API is unavailable.', 'danger');
    return;
  }
  try {
    const out = await window.appApi.selectDirectory({
      title: 'Select skill folder',
      buttonLabel: 'Import skill'
    });
    if (out?.canceled || !out?.path) return;
    const overwrite = window.confirm('Overwrite an existing user skill with the same folder name?');
    const imported = await window.appApi.importAgenticSkillFolder({
      sourceDir: out.path,
      overwrite
    });
    const key = `user:${imported?.skill?.name || ''}`;
    await refreshAdminSkills({ selectKey: key });
    if (key !== 'user:') await openAdminSkill(key, 'view');
    showAdminNotice('Skill imported.', 'good');
  } catch (err) {
    showAdminNotice(`Skill import failed: ${err.message}`, 'danger');
  }
}

async function deleteAdminSkill(skillKey) {
  const skill = adminSkillByKey(skillKey);
  if (!skill || skill.origin !== 'user' || typeof window.appApi.deleteAgenticSkill !== 'function') return;
  if (!window.confirm(`Delete user skill "${skill.name}"?`)) return;
  try {
    await window.appApi.deleteAgenticSkill({ name: skill.name });
    if (state.adminSelectedSkillKey === skillKey) {
      state.adminSelectedSkillKey = '';
      state.adminSkillEditor = null;
    }
    await refreshAdminSkills();
    showAdminNotice('Skill deleted.', 'good');
  } catch (err) {
    showAdminNotice(`Skill delete failed: ${err.message}`, 'danger');
  }
}

async function toggleAdminSkillPinned(skillKey) {
  const skill = adminSkillByKey(skillKey);
  if (!skill || skill.origin !== 'user' || typeof window.appApi.setAgenticSkillPinned !== 'function') return;
  try {
    await window.appApi.setAgenticSkillPinned({ name: skill.name, pinned: skill.pinned !== true });
    await refreshAdminSkills({ selectKey: skillKey });
    showAdminNotice(skill.pinned ? 'Skill unpinned.' : 'Skill pinned.', 'good');
  } catch (err) {
    showAdminNotice(`Skill pin failed: ${err.message}`, 'danger');
  }
}

async function toggleBuiltinAdminSkill(skillKey) {
  const skill = adminSkillByKey(skillKey);
  if (!skill || skill.origin !== 'builtin' || typeof window.appApi.setBuiltinAgenticSkillEnabled !== 'function') return;
  try {
    const enabled = skill.enabled === false;
    await window.appApi.setBuiltinAgenticSkillEnabled({ name: skill.name, enabled });
    await refreshAdminSkills({ selectKey: skillKey });
    showAdminNotice(enabled ? 'Built-in skill enabled.' : 'Built-in skill disabled.', 'good');
  } catch (err) {
    showAdminNotice(`Skill toggle failed: ${err.message}`, 'danger');
  }
}

async function refreshConfig() {
  state.configSnapshot = await window.appApi.getRuntimeConfig();
  applyInitialChatDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
  syncChatControls();
  syncConfigForm();
  renderKnowledgeSummary();
  renderOpsSummary();
  setInfo('opsRawConfig', state.configSnapshot);
  showAdminNotice(
    state.configSnapshot.restartRequired
      ? '일부 저장된 설정이 현재 실행 프로세스와 다릅니다. 재시작이 필요한 항목이 남아 있습니다.'
      : '저장된 설정과 현재 실행 설정이 일치합니다. upstream 연결값과 토큰은 즉시 반영됩니다.',
    state.configSnapshot.restartRequired ? 'warning' : 'good'
  );
  renderAdminOverview();
}

async function refreshStatus() {
  state.status = await window.appApi.getStatus();
  renderKnowledgeSummary();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
  renderOpsSummary();
  renderStatusSummary();
  renderAdminOverview();
  renderAdminVectorStatus();
}

function expandedWikiTreePaths(layer) {
  const layerValue = wikiTreeLayer(layer);
  return Object.entries(state.wikiTreeCollapsedPaths || {})
    .filter(([pathValue, collapsed]) => collapsed === false && wikiPathLayer(pathValue, layerValue) === layerValue)
    .map(([pathValue]) => normalizeWikiTreeParentPath(layerValue, pathValue))
    .filter((pathValue) => pathValue !== layerValue)
    .sort((left, right) => left.split('/').length - right.split('/').length || left.localeCompare(right, 'ko'));
}

async function rehydrateExpandedWikiTreePaths() {
  for (const layer of ['wiki', 'raw']) {
    for (const pathValue of expandedWikiTreePaths(layer)) {
      try {
        await loadWikiTreeChildren(layer, pathValue, { force: true, skipRender: true });
      } catch {
        removeWikiTreeCollapsedPathPrefix(pathValue);
      }
    }
  }
}

async function refreshWikiState() {
  if (typeof window.appApi?.wikiInit !== 'function') return;
  const selectedPathBeforeRefresh = String(state.wikiSelectedPath || '').trim();
  await window.appApi.wikiInit();
  const stats = await window.appApi.wikiStats();
  state.wikiStats = stats || null;
  state.wikiDocs = [];
  state.wikiFolders = [];
  state.wikiDocDetails = {};
  state.wikiTreeChildrenByPath = {};
  state.wikiTreeLoadingPaths = {};
  state.wikiTreeErrorByPath = {};
  state.wikiFilterDocsByKey = {};
  state.wikiFilterLoadingByKey = {};
  state.wikiFilterErrorByKey = {};
  await Promise.all([
    loadWikiTreeChildren('wiki', 'wiki', { force: true, skipRender: true }),
    loadWikiTreeChildren('raw', 'raw', { force: true, skipRender: true }),
    refreshWikiChangeSets()
  ]);
  await rehydrateExpandedWikiTreePaths();
  if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
    state.wikiCategoryFilter = 'all';
  }

  if (selectedPathBeforeRefresh && !wikiDocByPath(selectedPathBeforeRefresh)) {
    try {
      const selectedDetail = await loadWikiDocDetail(selectedPathBeforeRefresh);
      if (selectedDetail?.path) mergeWikiDocs([selectedDetail]);
    } catch {
      // The selected item may have been deleted by the action that triggered this refresh.
    }
  }
  if (!wikiDocByPath(state.wikiSelectedPath)) {
    state.wikiSelectedPath = state.wikiDocs[0]?.path || '';
  }
  await refreshSelectedWikiDocDetail();
  renderAdminVectorStatus();
}

async function syncWikiImportState() {
  const activeJob = activeWikiImportJob();
  const latestJob = latestWikiImportJob();
  const latestCompleted = latestCompletedWikiImportJob();
  state.wikiImportJobId = String(activeJob?.job_id || latestJob?.job_id || latestCompleted?.job_id || state.wikiImportJobId || '').trim();
  const latestStatus = String(latestJob?.status || '').trim();
  const latestJobId = String(latestJob?.job_id || '').trim();
  if (
    latestJobId &&
    latestStatus &&
    latestStatus !== 'completed' &&
    TERMINAL_JOB_STATUSES.has(latestStatus) &&
    latestJobId !== String(state.lastNotifiedWikiImportJobId || '').trim()
  ) {
    state.lastNotifiedWikiImportJobId = latestJobId;
    if (latestStatus === 'failed') {
      showIngestNotice(`Markdown 가져오기에 실패했습니다. ${wikiImportErrorMessage(latestJob.error)}`, 'danger');
    } else if (latestStatus === 'canceled') {
      showIngestNotice('Markdown 가져오기를 취소했습니다.', 'warning');
    }
  }
  const completedJobId = String(latestCompleted?.job_id || '').trim();
  if (latestJobId && latestJobId !== completedJobId && latestStatus !== 'completed') {
    return;
  }
  if (!completedJobId || completedJobId === String(state.lastAppliedWikiImportJobId || '').trim()) {
    return;
  }
  state.lastAppliedWikiImportJobId = completedJobId;
  state.lastNotifiedWikiImportJobId = completedJobId;
  showIngestNotice(wikiImportCompletionMessage(latestCompleted), 'good');
  const result = latestCompleted?.result && typeof latestCompleted.result === 'object' ? latestCompleted.result : null;
  const firstImported = Array.isArray(result?.importedPaths) ? String(result.importedPaths[0] || '').trim() : '';
  if (firstImported) {
    state.wikiSelectedPath = firstImported;
    if (state.wikiEditorMode === 'import') {
      clearWikiEditorMode();
    }
  }
  await refreshWikiState();
  renderKnowledgeSummary();
  renderWorkspaceSidebar();
}

async function syncWikiKbImportState() {
  const activeJob = activeWikiKbImportJob();
  const latestJob = latestWikiKbImportJob();
  const latestCompleted = latestCompletedWikiKbImportJob();
  state.wikiKbImportJobId = String(activeJob?.job_id || latestJob?.job_id || latestCompleted?.job_id || state.wikiKbImportJobId || '').trim();
  const latestStatus = String(latestJob?.status || '').trim();
  const latestJobId = String(latestJob?.job_id || '').trim();
  if (
    latestJobId &&
    latestStatus &&
    latestStatus !== 'completed' &&
    TERMINAL_JOB_STATUSES.has(latestStatus) &&
    latestJobId !== String(state.lastNotifiedWikiKbImportJobId || '').trim()
  ) {
    state.lastNotifiedWikiKbImportJobId = latestJobId;
    if (latestStatus === 'failed') {
      showIngestNotice(`KB ZIP 가져오기에 실패했습니다. ${wikiKbImportErrorMessage(latestJob.error)}`, 'danger');
    } else if (latestStatus === 'canceled') {
      showIngestNotice('KB ZIP 가져오기를 취소했습니다.', 'warning');
    }
  }
  const completedJobId = String(latestCompleted?.job_id || '').trim();
  if (latestJobId && latestJobId !== completedJobId && latestStatus !== 'completed') {
    return;
  }
  if (!completedJobId || completedJobId === String(state.lastAppliedWikiKbImportJobId || '').trim()) {
    return;
  }
  state.lastAppliedWikiKbImportJobId = completedJobId;
  state.lastNotifiedWikiKbImportJobId = completedJobId;
  showIngestNotice(wikiKbImportCompletionMessage(latestCompleted), 'good');
  const result = latestCompleted?.result && typeof latestCompleted.result === 'object' ? latestCompleted.result : null;
  const firstImported = Array.isArray(result?.importedPaths) ? String(result.importedPaths[0] || '').trim() : '';
  if (firstImported) {
    state.wikiSelectedPath = firstImported;
  }
  await refreshWikiState();
  renderKnowledgeSummary();
  renderWorkspaceSidebar();
}

async function syncVectorState() {
  const activeDrain = activeVectorDrainJob();
  const latestDrain = latestVectorDrainJob();
  const activeRebuild = activeVectorRebuildJob();
  const latestRebuild = latestVectorRebuildJob();
  state.wikiVectorDrainJobId = String(activeDrain?.job_id || latestDrain?.job_id || state.wikiVectorDrainJobId || '').trim();
  state.wikiVectorRebuildJobId = String(activeRebuild?.job_id || latestRebuild?.job_id || state.wikiVectorRebuildJobId || '').trim();

  const completedDrainId = String(latestDrain?.status || '') === 'completed' ? String(latestDrain?.job_id || '').trim() : '';
  const completedRebuildId = String(latestRebuild?.status || '') === 'completed' ? String(latestRebuild?.job_id || '').trim() : '';
  const drainChanged = completedDrainId && completedDrainId !== String(state.lastAppliedWikiVectorDrainJobId || '').trim();
  const rebuildChanged = completedRebuildId && completedRebuildId !== String(state.lastAppliedWikiVectorRebuildJobId || '').trim();
  if (!drainChanged && !rebuildChanged) return;
  if (drainChanged) state.lastAppliedWikiVectorDrainJobId = completedDrainId;
  if (rebuildChanged) state.lastAppliedWikiVectorRebuildJobId = completedRebuildId;
  await Promise.all([refreshWikiState(), refreshStatus()]);
}

async function refreshKbStats(options = {}) {
  await refreshWikiState();
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
}

async function refreshTokenMeta() {
  const profileId = currentProfileId();
  state.tokenMeta = await window.appApi.upstreamTokenMeta({ profileId });
  renderTokenMeta();
}

async function refreshHistory(options = {}) {
  const refreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
  state.historyRefreshGeneration = refreshGeneration;
  const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
  const forceScrollUserToken = state.workspaceChatUserScrollToken;
  const historyWasInitialized = Boolean(state.historyInitialized);
  const threadIdAtStart = String(state.threadId || '').trim();
  const [recent, threads, meta] = await Promise.all([
    window.appApi.listHistory({ limit: HISTORY_RECENT_LIMIT }),
    typeof window.appApi.listHistoryThreads === 'function' ? window.appApi.listHistoryThreads() : [],
    window.appApi.historyMeta()
  ]);
  if (refreshGeneration !== state.historyRefreshGeneration) return false;

  const workspacePreferredThreadId = historyWasInitialized
    ? String(options.preferredThreadId || threadIdAtStart || '').trim()
    : String(options.preferredThreadId || meta?.lastActiveThreadId || createNewThreadId()).trim();
  const reviewPreferredThreadId = String(options.preferredHistoryThreadId || state.historyReviewThreadId || workspacePreferredThreadId).trim();
  const threadIdsToLoad = [
    ...new Set([workspacePreferredThreadId, reviewPreferredThreadId].filter(Boolean))
  ];
  const threadMessageLists = await Promise.all(
    threadIdsToLoad.map((threadId) => window.appApi.listHistory({ threadId, limit: HISTORY_ACTIVE_THREAD_LIMIT }))
  );
  if (refreshGeneration !== state.historyRefreshGeneration) return false;
  const all = mergeHistoryMessages(recent || [], ...threadMessageLists);
  const groups = getThreadGroups(all || [], threads || []);
  const preferredThreadId = workspacePreferredThreadId;
  state.historyMeta = meta;
  state.threads = groups;
  state.threadId = resolveActiveThreadId(groups, preferredThreadId);
  state.historyReviewThreadId = resolveHistoryReviewThreadId(groups, reviewPreferredThreadId, state.threadId);
  state.historyInitialized = true;
  await persistActiveThreadId(state.threadId);
  const current = groups.find((row) => row.threadId === state.threadId);
  state.messages = current ? current.messages : [];
  const forceScrollToBottom = shouldHonorAsyncWorkspaceForceScroll(requestedForceScrollToBottom, forceScrollUserToken);

  renderWorkspaceSidebar();
  renderWorkspaceConversation({ forceScrollToBottom });
  renderOpsSummary();
  renderStatusSummary();
  renderAdminHistoryReview(all || [], groups, meta);
  setInfo('historySummary', {
    thread_count: groups.length,
    store: meta,
    preview: (all || []).slice(0, 40)
  });
  return true;
}

async function refreshJobs() {
  state.jobs = (await window.appApi.listJobs({ limit: 50 })) || [];
  const active = state.jobs.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || '')));
  const cancelEl = document.getElementById('cancelJobId');
  if (cancelEl && active?.job_id) cancelEl.value = active.job_id;
  setValue('jobFilter', state.jobFilter);
  await syncWikiImportState();
  await syncWikiKbImportState();
  await syncVectorState();
  renderWikiImportStatus();
  renderKbZipStatus();
  renderAdminVectorStatus();
  renderJobs();
  renderOpsSummary();
  setInfo('jobsRaw', state.jobs);
}

function clearPendingStream() {
  state.pendingMessages = [];
  state.activeStreamRequestId = '';
}

function messageThreadId(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return String(message?.thread_id || message?.threadId || metadata.thread_id || metadata.threadId || '').trim();
}

function pendingMessagesForThread(threadId = state.threadId) {
  const targetThreadId = String(threadId || '').trim();
  return (Array.isArray(state.pendingMessages) ? state.pendingMessages : [])
    .filter((message) => {
      const pendingThreadId = messageThreadId(message);
      return !targetThreadId || !pendingThreadId || pendingThreadId === targetThreadId;
    });
}

function visiblePendingMessages(threadId = state.threadId) {
  return pendingMessagesForThread(threadId)
    .map((msg) => ({ ...msg, streaming: false }))
    .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim() || messageThinkingContent(msg));
}

function messageClientRequestId(message) {
  const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
    ? message.metadata_json
    : message?.metadata && typeof message.metadata === 'object'
      ? message.metadata
      : {};
  return String(metadata.client_request_id || metadata.clientRequestId || '').trim();
}

function hasMatchingHistoryMessage(message) {
  const clientRequestId = messageClientRequestId(message);
  return (Array.isArray(state.messages) ? state.messages : []).some((row) => {
    if (String(row?.role || '') !== String(message?.role || '')) return false;
    const rowClientRequestId = messageClientRequestId(row);
    if (clientRequestId || rowClientRequestId) return clientRequestId && rowClientRequestId === clientRequestId;
    return String(row?.content || '').trim() === String(message?.content || '').trim();
  });
}

async function refreshHistoryPreservingPending(options = {}) {
  flushWorkspaceConversationRender();
  const targetThreadId = String(options.preferredThreadId || state.activeChatThreadId || state.threadId || '').trim();
  const fallbackMessages = visiblePendingMessages(targetThreadId);
  const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
  const forceScrollUserToken = state.workspaceChatUserScrollToken;
  const shouldForceScrollToBottom = () => shouldHonorAsyncWorkspaceForceScroll(requestedForceScrollToBottom, forceScrollUserToken);
  try {
    const refreshed = await refreshHistory({ ...options, preferredThreadId: targetThreadId });
    if (!refreshed || String(state.threadId || '').trim() !== targetThreadId) return false;
    state.pendingMessages = fallbackMessages.filter((msg) => !hasMatchingHistoryMessage(msg));
    state.activeStreamRequestId = '';
    renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
    return true;
  } catch {
    if (String(state.threadId || '').trim() !== targetThreadId) return false;
    state.pendingMessages = fallbackMessages;
    renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
    return false;
  }
}

function beginPendingStream(promptText, streamEnabled, clientRequestId = '', attachments = [], threadId = state.threadId) {
  const now = Date.now();
  const attachmentMetadata = chatAttachmentMetadataList(attachments);
  const requestThreadId = String(threadId || '').trim();
  const metadata = {
    ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
    ...(requestThreadId ? { thread_id: requestThreadId } : {}),
    ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {})
  };
  const existingPending = visiblePendingMessages(requestThreadId)
    .filter((msg) => !clientRequestId || messageClientRequestId(msg) !== clientRequestId);
  state.pendingMessages = [
    ...existingPending,
    { role: 'user', content: promptText, created_at: now, thread_id: requestThreadId, metadata_json: metadata }
  ];
  if (streamEnabled) {
    state.pendingMessages.push({ role: 'assistant', content: '', created_at: now + 1, streaming: true, thread_id: requestThreadId, metadata_json: metadata });
  }
  renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
}

function restoreWorkspacePromptFocusAfterRequest(requestThreadId) {
  const expectedThreadId = String(requestThreadId || '').trim();
  if (state.view !== 'workspace' || (expectedThreadId && expectedThreadId !== String(state.threadId || '').trim())) return;
  const active = document.activeElement;
  const promptEl = workspacePromptElement();
  const sendBtn = document.getElementById('sendChatBtn');
  if (!promptEl || ![null, document.body, document.documentElement, promptEl, sendBtn].includes(active)) return;
  window.requestAnimationFrame(() => {
    if (state.view !== 'workspace' || state.sending || document.body.classList.contains('nav-open')) return;
    if (expectedThreadId && expectedThreadId !== String(state.threadId || '').trim()) return;
    if (document.querySelector('.knowledge-modal-backdrop, .agentic-git-modal-backdrop')) return;
    const currentPrompt = workspacePromptElement();
    const currentActive = document.activeElement;
    const currentSendBtn = document.getElementById('sendChatBtn');
    if (![null, document.body, document.documentElement, currentPrompt, currentSendBtn].includes(currentActive)) return;
    focusElementWithoutScroll(currentPrompt);
  });
}

function releaseActiveChatRequest(options: any = {}) {
  const expectedRequestId = String(options.clientRequestId || '').trim();
  if (expectedRequestId && expectedRequestId !== String(state.activeChatRequestId || '').trim()) return;
  state.activeChatRequestId = '';
  state.activeStreamRequestId = '';
  state.activeChatThreadId = '';
  state.sending = false;
  state.cancelingChat = false;
  state.ragSearching = false;
  syncChatComposerState();
  restoreWorkspacePromptFocusAfterRequest(options.requestThreadId);
}

function finalizeCanceledPendingChat() {
  flushWorkspaceConversationRender();
  state.activeStreamRequestId = '';
  state.pendingMessages = state.pendingMessages
    .map((msg) => ({ ...msg, streaming: false }))
    .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim());
  renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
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

function isChatAbortError(err) {
  const message = String(err?.message || '');
  return err?.name === 'AbortError' || message.includes('chat_aborted:');
}

async function cancelActiveChat() {
  if (!state.sending || !state.activeChatRequestId || state.cancelingChat) return;
  state.cancelingChat = true;
  showChatNotice('중단 요청을 보내는 중입니다...', 'warning');
  syncChatComposerState();
  try {
    await window.appApi.abortChat({
      clientRequestId: state.activeChatRequestId,
      reason: 'renderer_canceled'
    });
  } catch (err) {
    state.cancelingChat = false;
    showChatNotice(`중단 요청 실패: ${err.message}`, 'danger');
    syncChatComposerState();
  }
}

function handleChatStream(event) {
  if (state.agenticStreamRequestId && event?.streamRequestId === state.agenticStreamRequestId) {
    handleAgenticStream(event);
    return;
  }
  if (!event || event.streamRequestId !== state.activeStreamRequestId) return;
  const pendingAssistant = state.pendingMessages.find((msg) => (
    msg.role === 'assistant' &&
    messageClientRequestId(msg) === String(state.activeChatRequestId || '').trim() &&
    messageThreadId(msg) === String(state.activeChatThreadId || state.threadId || '').trim()
  ));
  let conversationNeedsRender = false;
  if (event.ragTrace) {
    applyRagTraceToDebug(event.ragTrace);
    if (pendingAssistant) {
      pendingAssistant.metadata_json = {
        ...(pendingAssistant.metadata_json || {}),
        rag_trace: event.ragTrace
      };
      pendingAssistant.rag_trace = event.ragTrace;
      conversationNeedsRender = true;
    }
  }
  if (event.delta && pendingAssistant) {
    const hadContent = Boolean(pendingAssistant.content);
    pendingAssistant.content += event.delta;
    if (!hadContent) {
      state.ragSearching = false;
      showChatNotice('스트리밍 응답을 수신 중입니다...', 'good');
      renderStatusSummary();
    }
    conversationNeedsRender = true;
  }
  if (event.reasoning && pendingAssistant) {
    pendingAssistant.reasoning_content = appendReadableTextChunk(String(pendingAssistant.reasoning_content || ''), event.reasoning);
    pendingAssistant.metadata_json = {
      ...(pendingAssistant.metadata_json || {}),
      reasoning_content: pendingAssistant.reasoning_content
    };
    if (!pendingAssistant.content) {
      state.ragSearching = false;
      showChatNotice('thinking을 수신 중입니다...', 'neutral');
      renderStatusSummary();
    }
    conversationNeedsRender = true;
  }
  if (event.agentic && pendingAssistant) {
    const nextEvents = [
      ...(Array.isArray(pendingAssistant.agentic_events) ? pendingAssistant.agentic_events : []),
      event.agentic
    ].slice(-20);
    pendingAssistant.agentic_events = nextEvents;
    pendingAssistant.metadata_json = {
      ...(pendingAssistant.metadata_json || {}),
      agentic_events: nextEvents
    };
    const label = agenticEventLabel(event.agentic);
    if (label) {
      showChatNotice(label, event.agentic?.type === 'tool_result' && event.agentic?.output?.ok === false ? 'warning' : 'neutral');
    }
    state.ragSearching = false;
    conversationNeedsRender = true;
    renderStatusSummary();
  }
  if (conversationNeedsRender) {
    scheduleWorkspaceConversationRender();
  }
  if (event.error) {
    showChatNotice(`스트림 파싱 경고: ${event.error}`, 'warning');
  }
  if (event.done) {
    flushWorkspaceConversationRender();
  }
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

function handleWikiMaterializeStream(event) {
  if (!event || event.streamRequestId !== state.wikiMaterializeStreamRequestId) return;
  if (!event.done && !event.error) return;
  const rawPath = String(event.path || state.wikiMaterializingPath || '').trim();
  if (!rawPath) return;
  const previous = activeMaterializeStreamForRaw(rawPath) || {
    streamRequestId: event.streamRequestId,
    startedAt: Date.now()
  };
  const next = {
    ...previous,
    streamRequestId: event.streamRequestId,
    done: Boolean(event.done),
    error: String(event.error || previous.error || '')
  };
  state.wikiMaterializeStreamDrafts = {
    ...(state.wikiMaterializeStreamDrafts || {}),
    [rawPath]: next
  };
  if (event.error) {
    showIngestNotice(`LLM stream error: ${event.error}`, 'warning');
  }
}

async function sendChat() {
  if (state.sending) return;
  if (Number(state.chatAttachmentPendingCount || 0) > 0) {
    showChatNotice('첨부 처리가 끝난 뒤 전송해 주세요.', 'warning');
    return;
  }
  const promptEl = workspacePromptElement();
  if (!promptEl) return;
  const requestThreadId = String(state.threadId || '').trim();
  const attachmentsForSend = [...(Array.isArray(state.chatAttachments) ? state.chatAttachments : [])];
  const rawText = String(state.chatDraft || promptEl.value || '').trim();
  const hasTextAttachments = attachmentsForSend.some((attachment) => String(attachment?.kind || '') === 'text');
  const text = rawText || (attachmentsForSend.length ? (hasTextAttachments ? CHAT_TEXT_DEFAULT_PROMPT : CHAT_IMAGE_DEFAULT_PROMPT) : '');
  if (!text && !attachmentsForSend.length) return;

  state.model = (document.getElementById('workspaceModelSelect')?.value || state.model).trim() || fallbackModelId();
  renderModelSelect();

  const requestContext = {
    threadId: requestThreadId,
    model: state.model,
    stream: Boolean(state.stream),
    ragEnabled: Boolean(state.ragEnabled),
    docTopK: Number(state.docTopK)
  };
  const historyMessages = currentThreadPayloadMessages(requestThreadId);
  const streamRequestId = requestContext.stream ? `stream-${Date.now()}-${Math.random().toString(16).slice(2)}` : '';
  const clientRequestId = `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.activeChatRequestId = clientRequestId;
  state.activeStreamRequestId = streamRequestId;
  state.activeChatThreadId = requestThreadId;
  state.sending = true;
  state.cancelingChat = false;
  state.agenticEnabled = false;
  lastRagCompactionNoticeKey = '';
  state.ragSearching = Boolean(requestContext.ragEnabled && !attachmentsForSend.length);
  if (!state.ragSearching) {
    state.ragSearchDebug = null;
    state.ragSearchDebugRequestId = '';
  }
  promptEl.value = '';
  state.chatDraft = '';
  state.chatAttachments = [];
  resizeWorkspacePrompt();
  renderChatAttachmentPreview();
  beginPendingStream(text, Boolean(streamRequestId), clientRequestId, attachmentsForSend, requestThreadId);
  showChatNotice(
    attachmentsForSend.length
      ? '첨부를 포함한 요청을 전송합니다.'
      : requestContext.ragEnabled
        ? 'Wiki RAG 검색 중입니다...'
        : 'RAG 없이 요청을 전송합니다.',
    attachmentsForSend.length ? 'neutral' : requestContext.ragEnabled ? 'warning' : 'neutral'
  );
  syncChatComposerState();

  try {
    const output = await submitChatWithCompactionFallback(
      text,
      streamRequestId,
      clientRequestId,
      attachmentsForSend,
      requestContext,
      historyMessages
    );
    if (output?.ragTrace) {
      applyRagTraceToDebug(output.ragTrace);
    }

    state.ragSearching = false;
    renderStatusSummary();

    if (output?.status >= 200 && output?.status < 300) {
      if (!requestContext.stream) {
        const assistantText = parseAssistantFromCompletion(output) || parseAssistantFromSse(output?.sse);
        showChatNotice(assistantText ? '응답을 받았습니다.' : '응답을 받았지만 텍스트가 비어 있습니다.', assistantText ? 'good' : 'warning');
      } else {
        showChatNotice('스트리밍 응답이 완료되었습니다.', 'good');
      }
      await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
    } else {
      await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
      const message = output?.body?.error?.message || `HTTP ${output?.status || 'unknown'}`;
      showChatNotice(`요청 실패: ${message}`, 'danger');
    }
  } catch (err) {
    if (isChatAbortError(err)) {
      finalizeCanceledPendingChat();
      await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
      showChatNotice('응답 생성을 중단했습니다.', 'warning');
    } else {
      await refreshHistoryPreservingPending({ forceScrollToBottom: true, preferredThreadId: requestThreadId });
      showChatNotice(`오류: ${err.message}`, 'danger');
    }
  } finally {
    releaseActiveChatRequest({ requestThreadId, clientRequestId });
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

async function runWikiAction(fn, successMessage = 'LLM Wiki 작업이 완료되었습니다.', options = {}) {
  return withUiBusy(async () => {
    try {
      const out = await fn();
      setInfo('ingestResult', out);
      const message = typeof successMessage === 'function' ? successMessage(out) : successMessage;
      if (message) {
        showIngestNotice(message, 'good');
      }
      if (typeof options.refresh === 'function') {
        await options.refresh(out);
      } else {
        await refreshWikiState();
      }
      renderKnowledgeSummary();
      renderKnowledgeWorkbench();
      renderWorkspaceSidebar();
      return out;
    } catch (err) {
      showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
      setInfo('ingestResult', `오류: ${err.message}`);
      return null;
    }
  });
}

function friendlyWikiErrorMessage(err) {
  const message = String(err?.message || err || '');
  if (message.includes('invalid_materialize_llm_json')) {
    const preview = message.split('invalid_materialize_llm_json:')[1];
    return preview
      ? `LLM 응답을 Wiki 정리본으로 해석하지 못했습니다. 응답 일부: ${preview}`
      : 'LLM 응답을 Wiki 정리본 JSON 또는 Markdown으로 해석하지 못했습니다. 모델/업스트림 설정을 확인하세요.';
  }
  if (message.includes('materialize_llm_base_url_required')) return 'LLM upstream URL이 설정되어 있지 않습니다.';
  if (message.includes('materialize_llm_model_required')) return 'LLM 정리에 사용할 모델이 설정되어 있지 않습니다.';
  if (message.includes('materialize_llm_model_not_found')) return `LLM 정리에 사용할 모델을 upstream에서 찾지 못했습니다. Admin의 기본 모델을 현재 실행 중인 모델로 다시 선택하고 설정 저장을 눌러주세요. 상세: ${message}`;
  if (message.includes('Open WebUI: Server Connection Error') || message.includes('Server Connection Error')) {
    return `Open WebUI가 모델 백엔드에 연결하지 못했습니다. 모델 이름과 실행 상태를 확인한 뒤 다시 시도하세요. 상세: ${message}`;
  }
  if (message.includes('materialize_llm_request_failed')) return `LLM 요청이 실패했습니다: ${message}`;
  if (message.includes('materialize_source_coverage_incomplete')) return '원본 반영 검사에서 누락이 발견되어 적용을 중단했습니다. Wiki를 다시 생성하세요.';
  if (message.includes('materialize_selected_items_coverage_incomplete')) return '선택 해제한 Wiki에만 존재하는 원본 정보가 있어 적용할 수 없습니다. 해당 Wiki를 다시 포함하세요.';
  if (message.includes('wiki_materialize_omissions_unreviewed')) return '원본 제외 후보를 모두 확인하고 승인해야 변경을 적용할 수 있습니다.';
  if (message.includes('wiki_change_set_conflict') || message.includes('materialized_doc_conflict')) return 'Wiki가 초안 생성 후 변경되었습니다. 최신 내용을 불러와 변경 초안을 다시 검토하세요.';
  if (message.includes('raw_source_conflict')) return 'Source가 편집을 시작한 뒤 다른 작업에서 변경되었습니다. 최신 Source를 다시 불러온 뒤 수정 내용을 합쳐주세요.';
  if (message.includes('wiki_update_conflict')) return 'Wiki가 편집을 시작한 뒤 다른 작업에서 변경되었습니다. 최신 revision을 다시 연 뒤 수정 내용을 합쳐주세요.';
  if (message.includes('wiki_revision_conflict')) return '문서가 revision 목록을 연 뒤 변경되었습니다. 최신 문서를 불러온 다음 다시 복원하세요.';
  return `오류: ${message}`;
}

function collectMaterializedDoc(rawPath) {
  const host = Array.from(document.querySelectorAll('[data-wiki-materialized-doc]'))
    .find((node) => String(node.dataset.wikiMaterializedDoc || '') === String(rawPath || ''));
  if (!host) return null;
  const bodyEditor = host.querySelector('[data-wiki-materialized-body]');
  return {
    targetPath: host.querySelector('.wiki-materialize-target')?.value?.trim() || '',
    title: host.querySelector('.wiki-materialize-title')?.value?.trim() || '',
    type: host.querySelector('.wiki-materialize-type')?.value?.trim() || '',
    category: host.querySelector('.wiki-materialize-category')?.value?.trim() || '',
    summary: host.querySelector('.wiki-materialize-summary')?.value || '',
    tags: parseTags(host.querySelector('.wiki-materialize-tags')?.value || ''),
    bodyMarkdown: bodyEditor?.value || ''
  };
}

async function saveAdminConfig() {
  try {
    const config = readConfigForm();
    if (
      String(config?.wiki?.embeddingProvider || '').trim() === 'local_transformers'
      && String(config?.wiki?.embeddingDevice || '').trim().toLowerCase() === 'webgpu'
    ) {
      showAdminNotice('WebGPU 임베딩 실행 가능 여부를 테스트한 뒤 설정을 저장합니다.', 'neutral');
    }
    state.configSnapshot = await window.appApi.saveRuntimeConfig({ config });
    const savedModel = String(
      state.configSnapshot?.saved?.upstream?.model
      || state.configSnapshot?.applied?.upstream?.model
      || ''
    ).trim();
    if (savedModel) {
      state.model = savedModel;
    }
    state.adminAgenticMcpJsonDraft = '';
    syncConfigForm();
    setInfo('opsRawConfig', state.configSnapshot);
    const probe = state.configSnapshot?.embeddingDeviceProbe || {};
    const restartSuffix = state.configSnapshot.restartRequired ? ' 일부 항목은 재시작 후 적용됩니다.' : '';
    if (probe.probed && String(probe.runtimeDevice || '').toLowerCase() === 'cpu') {
      const reason = probe.fallbackReason ? ` 사유: ${probe.fallbackReason}` : '';
      showAdminNotice(`WebGPU 임베딩 테스트가 CPU로 대체되어 설정값을 cpu로 저장했습니다.${reason}${restartSuffix}`, 'warning');
    } else if (probe.probed && String(probe.runtimeDevice || '').toLowerCase() === 'webgpu') {
      showAdminNotice(`WebGPU 임베딩 테스트에 성공해 설정값을 webgpu로 저장했습니다.${restartSuffix}`, state.configSnapshot.restartRequired ? 'warning' : 'good');
    } else {
      showAdminNotice(
        state.configSnapshot.restartRequired
          ? '설정을 저장했습니다. upstream 연결값은 즉시 반영됐고, 일부 항목은 재시작 후 적용됩니다.'
          : '설정을 저장했습니다. upstream 연결값이 즉시 반영되었습니다.',
        state.configSnapshot.restartRequired ? 'warning' : 'good'
      );
    }
    await Promise.all([refreshStatus(), refreshTokenMeta(), refreshRuntimeModels()]);
    await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
  } catch (err) {
    showAdminNotice(`설정 저장 실패: ${err.message}`, 'danger');
  }
}

async function prewarmAdminEmbedding() {
  const button = document.getElementById('adminPrewarmEmbeddingBtn');
  if (button) button.disabled = true;
  showAdminNotice('Embedding model을 미리 준비하고 있습니다.', 'neutral');
  try {
    const out = await window.appApi.wikiPrewarmEmbedding({});
    const stats = await window.appApi.wikiStats();
    state.wikiStats = stats || null;
    await refreshStatus();
    renderAdminVectorStatus();
    const ok = out?.ok === true;
    const skipped = out?.skipped === true;
    const warmed = out?.warmed === true;
    const alreadyWarm = out?.alreadyWarm === true;
    const reason = String(out?.reason || '').trim();
    const runtime = String(out?.runtimeStatus?.runtimeDevice || '').trim();
    const elapsed = Number(out?.telemetry?.hostTotalMs || out?.telemetry?.coldStartRuntimeMs || 0);
    const detail = [
      runtime ? `runtime=${runtime}` : '',
      elapsed > 0 ? `elapsed=${formatCompactJobDuration(elapsed)}` : ''
    ].filter(Boolean).join(' · ');
    const reasonText = reason === 'embedding_host_prewarm_not_local'
      ? 'Local Transformers embedding이 활성화되어 있지 않습니다.'
      : reason === 'embedding_host_prewarm_unavailable'
        ? 'Embedding prewarm 기능을 사용할 수 없습니다.'
        : reason || 'Embedding model이 준비되지 않았습니다.';
    if (!ok) {
      showAdminNotice(`Embedding model 준비 실패: ${reasonText}`, 'danger');
      return;
    }
    if (reason === 'embedding_host_prewarm_not_local' || reason === 'embedding_host_prewarm_unavailable') {
      showAdminNotice(`Embedding model 준비를 건너뛰었습니다: ${reasonText}`, 'warning');
      return;
    }
    if (alreadyWarm || reason === 'embedding_host_already_warm') {
      showAdminNotice(`Embedding model이 이미 준비되어 있습니다.${detail ? ` ${detail}` : ''}`, 'good');
      return;
    }
    if (warmed && !skipped) {
      showAdminNotice(`Embedding model 준비가 완료됐습니다.${detail ? ` ${detail}` : ''}`, 'good');
      return;
    }
    showAdminNotice(`Embedding model 준비를 건너뛰었습니다: ${reasonText}`, 'warning');
  } catch (err) {
    showAdminNotice(`Embedding model 준비 실패: ${err.message}`, 'danger');
  } finally {
    if (button) button.disabled = false;
  }
}

async function rebuildAdminVectorIndex(forceFullRebuild = false) {
  const button = document.getElementById(forceFullRebuild ? 'adminFullRebuildVectorIndexBtn' : 'adminRebuildVectorIndexBtn');
  if (button) button.disabled = true;
  showAdminNotice('Wiki vector index 재색인을 백그라운드에서 시작합니다.', 'neutral');
  try {
    const out = await window.appApi.startWikiVectorRebuildJob(forceFullRebuild ? { forceFullRebuild: true } : {});
    state.wikiVectorRebuildJobId = String(out?.job_id || '').trim();
    await refreshJobs();
    renderAdminVectorProgress();
    showAdminNotice('Vector 재색인 작업을 시작했습니다. 진행률은 Semantic Vector 카드에서 확인할 수 있습니다.', 'neutral');
  } catch (err) {
    showAdminNotice(`Vector 재색인 실패: ${err.message}`, 'danger');
  } finally {
    renderAdminVectorProgress();
  }
}

async function startAdminVectorDrain() {
  const button = document.getElementById('adminDrainVectorSyncBtn');
  if (button) button.disabled = true;
  showAdminNotice('Wiki vector drain 작업을 시작합니다.', 'neutral');
  try {
    const out = await window.appApi.startWikiVectorDrainJob({});
    state.wikiVectorDrainJobId = String(out?.job_id || '').trim();
    await refreshJobs();
    renderAdminVectorProgress();
    if (out?.reason === 'queue_empty') {
      showAdminNotice('Vector drain 대기열이 비어 있습니다.', 'neutral');
    } else {
      showAdminNotice('Vector drain 작업을 시작했습니다. 진행률은 Semantic Vector 카드에서 확인할 수 있습니다.', 'neutral');
    }
  } catch (err) {
    showAdminNotice(`Vector drain 시작 실패: ${err.message}`, 'danger');
  } finally {
    renderAdminVectorProgress();
  }
}

async function cancelSelectedJob(jobId) {
  if (!jobId) return;
  try {
    await window.appApi.cancelJob({ jobId });
    await refreshJobs();
  } catch (err) {
    setInfo('jobsRaw', '오류: ' + err.message);
  }
}

function mergeWikiDocIntoState(doc, previousPath = '') {
  if (!doc?.path) return doc || null;
  const oldPath = String(previousPath || doc.path);
  const rows = wikiDocs().filter((row) => ![oldPath, String(doc.path)].includes(String(row?.path || '')));
  state.wikiDocs = [...rows, doc];
  if (oldPath !== String(doc.path)) delete wikiDocDetailCache()[oldPath];
  cacheWikiDocDetail(doc);
  return doc;
}

function wikiSourceEditorValue(rawPath) {
  const key = String(rawPath || '').trim();
  const editor = Array.from(document.querySelectorAll('[data-wiki-source-body]'))
    .find((node) => String(node.dataset.wikiSourceBody || '') === key);
  const detailEditor = document.getElementById('wikiDetailBody');
  const draft = wikiSourceDraftState(key);
  if (editor) return String(editor.value || '');
  if (detailEditor && String(state.wikiEditingPath || state.wikiSelectedPath || '') === key) return String(detailEditor.value || '');
  if (draft) return String(draft.value || '');
  return String(wikiDocByPath(key)?.body_markdown || '');
}

async function saveWikiRawSourceEditor(rawPath, options = {}) {
  const key = String(rawPath || '').trim();
  const doc = wikiDocByPath(key);
  if (!doc || doc.layer !== 'raw') throw new Error('저장할 Source를 찾을 수 없습니다.');
  if (!wikiSourceDraftIsDirty(key) && !options.force) return doc;
  const bodyMarkdown = Object.prototype.hasOwnProperty.call(options, 'bodyMarkdown')
    ? String(options.bodyMarkdown || '')
    : wikiSourceEditorValue(key);
  const draftUpdatedAt = Number(wikiSourceDraftState(key)?.updatedAt || 0);
  const out = await window.appApi.wikiReplaceRawSource({
    path: key,
    title: Object.prototype.hasOwnProperty.call(options, 'title') ? options.title : doc.title || wikiSourceDisplayTitle(doc),
    summary: Object.prototype.hasOwnProperty.call(options, 'summary') ? options.summary : doc.summary || '',
    tags: Object.prototype.hasOwnProperty.call(options, 'tags') ? options.tags : Array.isArray(doc.tags) ? doc.tags : [],
    bodyMarkdown,
    expectedSourceRevision: Number(doc.source_revision || doc.sourceRevision || 1),
    baseContentHash: String(doc.content_hash || doc.contentHash || ''),
    editOrigin: options.editOrigin || 'human',
    changeSummary: options.changeSummary || 'source editor save'
  });
  if (out?.status === 'split_required') throw new Error('원본이 너무 큽니다. 본문을 나눠서 저장하세요.');
  const responseDoc = out?.document && typeof out.document === 'object'
    ? out.document
    : out?.doc && typeof out.doc === 'object'
      ? out.doc
      : { ...out, body_markdown: bodyMarkdown };
  let savedDoc = { ...doc, ...responseDoc };
  const savedPath = String(savedDoc?.path || out?.path || key).trim() || key;
  savedDoc.path = savedPath;
  if (typeof window.appApi?.wikiGetDoc === 'function') {
    try {
      const refreshed = await window.appApi.wikiGetDoc({ path: savedPath });
      if (refreshed) savedDoc = { ...savedDoc, ...refreshed };
    } catch {
      // Preserve the saved row plus the pre-save relationship metadata until the next refresh.
    }
  }
  mergeWikiDocIntoState(savedDoc, key);
  const latestDraft = wikiSourceDraftState(key);
  if (latestDraft && Number(latestDraft.updatedAt || 0) !== draftUpdatedAt) {
    state.wikiSourceDrafts = {
      ...(state.wikiSourceDrafts || {}),
      [savedPath]: {
        ...latestDraft,
        baseline: bodyMarkdown,
        dirty: String(latestDraft.value || '') !== bodyMarkdown
      }
    };
    if (savedPath !== key) clearWikiSourceDraft(key);
  } else {
    clearWikiSourceDraft(key);
    if (savedPath !== key) clearWikiSourceDraft(savedPath);
  }
  state.wikiSelectedPath = savedPath;
  return savedDoc;
}

async function materializeWikiRawSource(rawPath) {
  const originalPath = String(rawPath || '').trim();
  if (!originalPath || state.wikiMaterializingPath) return null;
  let docPath = originalPath;
  try {
    if (wikiSourceDraftIsDirty(originalPath)) {
      showIngestNotice('Source 편집본을 저장한 뒤 Wiki 변경 초안을 만듭니다.', 'warning');
      const saved = await saveWikiRawSourceEditor(originalPath);
      docPath = String(saved?.path || originalPath);
    }
    resetToRawSourceDetail(docPath);
    const streamRequestId = `wiki-materialize-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    state.wikiMaterializingPath = docPath;
    state.wikiMaterializeStreamRequestId = streamRequestId;
    state.wikiMaterializeStreamDrafts = {
      ...(state.wikiMaterializeStreamDrafts || {}),
      [docPath]: { streamRequestId, startedAt: Date.now() }
    };
    showIngestNotice('기본 설정으로 Wiki를 생성 중입니다. 생성 후 원본 반영 검사를 자동으로 수행합니다.', 'warning');
    renderKnowledgeWorkbench();
    const out = await window.appApi.wikiMaterializeRawSource({ path: docPath, streamRequestId });
    setInfo('ingestResult', out);
    const normalizedChangeSet = rememberWikiChangeSet(out);
    if (normalizedChangeSet) await hydrateWikiChangeSetCurrentDocs(normalizedChangeSet);
    if (out?.document || Array.isArray(out?.documents) || normalizedChangeSet) {
      state.wikiMaterializedDocs = { ...(state.wikiMaterializedDocs || {}), [docPath]: out };
      delete state.wikiMaterializeStreamDrafts?.[docPath];
      const coverage = normalizedChangeSet?.coverage || out?.coverage || {};
      const coverageCopy = Number(coverage.missingCount || 0) > 0
        ? ` 원본 누락 가능 항목 ${formatNumber(coverage.missingCount)}개를 확인하세요.`
        : Number(coverage.omittedCount || 0) > 0
          ? ` 원본 제외 후보 ${formatNumber(coverage.omittedCount)}개를 확인하세요.`
          : ' 모든 원본 단위가 Wiki에 보존됐습니다.';
      showIngestNotice(normalizedChangeSet ? `Wiki 변경 초안이 준비됐습니다.${coverageCopy}` : 'LLM Wiki를 생성했습니다.', 'good');
    }
    return out;
  } catch (err) {
    const message = String(err?.message || err || '');
    if (message.includes('wiki_materialize_canceled')) {
      showIngestNotice('Wiki 생성을 취소했습니다.', 'neutral');
      setInfo('ingestResult', 'Wiki 생성 취소');
    } else {
      showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
      setInfo('ingestResult', `오류: ${message}`);
    }
    return null;
  } finally {
    state.wikiMaterializingPath = '';
    state.wikiMaterializeStreamRequestId = '';
    delete state.wikiMaterializeStreamDrafts?.[docPath];
    renderKnowledgeSummary();
    renderKnowledgeWorkbench();
  }
}

async function cancelWikiMaterialize() {
  const streamRequestId = String(state.wikiMaterializeStreamRequestId || '').trim();
  if (!streamRequestId || typeof window.appApi?.wikiCancelMaterialize !== 'function') return;
  const button = document.querySelector('[data-wiki-cancel-materialize]');
  if (button) {
    button.disabled = true;
    button.textContent = '취소 중…';
  }
  try {
    await window.appApi.wikiCancelMaterialize({
      streamRequestId,
      reason: 'user_canceled'
    });
    showIngestNotice('Wiki 생성을 취소하는 중입니다.', 'neutral');
  } catch (err) {
    if (button) {
      button.disabled = false;
      button.textContent = '취소';
    }
    showIngestNotice(`취소 요청에 실패했습니다: ${String(err?.message || err || '')}`, 'danger');
  }
}

function findWikiChangeSet(changeSetId) {
  const id = String(changeSetId || '').trim();
  if (!id) return null;
  const candidates = [
    ...(state.wikiChangeSets || []),
    ...Object.values(state.wikiMaterializedDocs || {}).map(normalizeWikiChangeSet).filter(Boolean),
    ...Object.values(state.wikiAiDrafts || {}).map(normalizeWikiChangeSet).filter(Boolean)
  ];
  return candidates.find((row) => String(row?.id || '') === id) || null;
}

async function openWikiChangeSet(changeSetId) {
  const id = String(changeSetId || '').trim();
  if (!id) return;
  let changeSet = findWikiChangeSet(id);
  if (typeof window.appApi?.wikiGetChangeSet === 'function') {
    try {
      changeSet = normalizeWikiChangeSet(await window.appApi.wikiGetChangeSet({ changeSetId: id })) || changeSet;
    } catch {
      // Keep the summary row when the full read is temporarily unavailable.
    }
  }
  changeSet = rememberWikiChangeSet(changeSet);
  if (!changeSet) {
    showIngestNotice('변경 세트를 찾을 수 없습니다.', 'warning');
    return;
  }
  await hydrateWikiChangeSetCurrentDocs(changeSet);
  const sourcePath = String(changeSet.sourcePath || changeSet.items[0]?.sourcePath || '').trim();
  if (sourcePath && wikiDocByPath(sourcePath)?.layer === 'raw') {
    state.wikiMaterializedDocs = {
      ...(state.wikiMaterializedDocs || {}),
      [sourcePath]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
    };
    state.knowledgeTab = 'raw';
    state.wikiSelectedPath = sourcePath;
  } else {
    const targetPath = changeSet.items[0]?.targetPath || '';
    state.wikiAiDrafts = {
      ...(state.wikiAiDrafts || {}),
      [targetPath]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
    };
    state.knowledgeTab = 'wiki';
    state.wikiSelectedPath = targetPath;
  }
  clearWikiEditorMode();
  if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
  renderKnowledgeWorkbench();
}

function collectWikiChangeSetDraft(changeSetId) {
  const host = Array.from(document.querySelectorAll('[data-wiki-change-set-editor]'))
    .find((node) => String(node.dataset.wikiChangeSetEditor || '') === String(changeSetId || ''));
  const changeSet = findWikiChangeSet(changeSetId);
  if (!host) return changeSet
    ? materializeDraftForChangeSet(changeSet, state.wikiMaterializeDraftsById)
    : null;
  const draftDocument = {
    itemId: host.querySelector('[data-wiki-change-set-body]')?.dataset?.wikiChangeSetBody || '',
    title: host.querySelector('[data-wiki-change-set-title]')?.value?.trim() || '',
    summary: host.querySelector('[data-wiki-change-set-summary]')?.value || '',
    tags: parseTags(host.querySelector('[data-wiki-change-set-tags]')?.value || ''),
    bodyMarkdown: host.querySelector('[data-wiki-change-set-body]')?.value || ''
  };
  if (changeSet && isSingleMaterializeChangeSet(changeSet)) {
    state.wikiMaterializeDraftsById = rememberMaterializeDraft(
      state.wikiMaterializeDraftsById,
      changeSet,
      draftDocument
    );
  }
  return draftDocument;
}

async function applyWikiChangeSet(changeSetId) {
  const changeSet = findWikiChangeSet(changeSetId);
  if (!changeSet || typeof window.appApi?.wikiApplyChangeSet !== 'function') {
    showIngestNotice('적용할 변경 세트를 찾을 수 없습니다.', 'warning');
    return;
  }
  const editableMaterialize = isSingleMaterializeChangeSet(changeSet);
  const document = editableMaterialize ? collectWikiChangeSetDraft(changeSet.id) : null;
  const includedItemIds = editableMaterialize
    ? []
    : includedWikiChangeSetItemIds(state.wikiChangeSetIncludedById, changeSet);
  if (editableMaterialize && (!document?.itemId || !String(document.bodyMarkdown || '').trim())) {
    showIngestNotice('반영할 편집 초안을 찾을 수 없습니다.', 'warning');
    return;
  }
  if (!editableMaterialize && !includedItemIds.length) {
    showIngestNotice('적용할 Wiki 항목을 하나 이상 선택하세요.', 'warning');
    return;
  }
  const coverageBlockReason = editableMaterialize ? '' : wikiChangeSetCoverageBlockReason(changeSet, {
    includedById: state.wikiChangeSetIncludedById,
    acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
  });
  if (coverageBlockReason) {
    showIngestNotice(coverageBlockReason, 'warning');
    return;
  }
  const applyPayload = buildWikiChangeSetApplyPayload(changeSet, {
    document,
    includedById: state.wikiChangeSetIncludedById,
    acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
  });
  await runWikiAction(async () => {
    let out = null;
    try {
      out = await window.appApi.wikiApplyChangeSet(applyPayload);
    } catch (err) {
      const message = String(err?.message || err || '');
      if (!message.includes('wiki_change_set_conflict') && !message.includes('materialized_doc_conflict')) throw err;
      changeSet.status = 'conflict';
      await hydrateWikiChangeSetCurrentDocs(changeSet, { force: true });
      showIngestNotice('Wiki가 초안 생성 후 변경되어 적용이 중단됐습니다. 최신 Wiki와 차이를 다시 검토하세요.', 'danger');
      return { ok: false, status: 'conflict', conflicts: [{ message }] };
    }
    const conflicts = Array.isArray(out?.conflicts) ? out.conflicts : [];
    if (conflicts.length || String(out?.status || '').toLowerCase() === 'conflict') {
      changeSet.status = 'conflict';
      await hydrateWikiChangeSetCurrentDocs(changeSet, { force: true });
      showIngestNotice(`충돌 ${formatNumber(conflicts.length || 1)}건이 있어 적용하지 못했습니다. 현재 Wiki와 다시 비교하세요.`, 'danger');
      return out;
    }
    state.wikiChangeSets = (state.wikiChangeSets || []).filter((row) => String(row?.id || '') !== String(changeSet.id));
    Object.keys(state.wikiMaterializedDocs || {}).forEach((key) => {
      if (normalizeWikiChangeSet(state.wikiMaterializedDocs[key])?.id === changeSet.id) delete state.wikiMaterializedDocs[key];
    });
    Object.keys(state.wikiAiDrafts || {}).forEach((key) => {
      if (normalizeWikiChangeSet(state.wikiAiDrafts[key])?.id === changeSet.id) delete state.wikiAiDrafts[key];
    });
    state.wikiMaterializeDraftsById = clearMaterializeDraft(state.wikiMaterializeDraftsById, changeSet.id);
    const appliedDocs = Array.isArray(out?.appliedDocs) ? out.appliedDocs : Array.isArray(out?.applied_docs) ? out.applied_docs : [];
    const appliedPath = String(
      appliedDocs[0]?.path
      || appliedDocs[0]?.targetPath
      || changeSet.items.find((item) => editableMaterialize || includedItemIds.includes(item.itemId))?.targetPath
      || ''
    );
    state.knowledgeTab = 'wiki';
    state.wikiSelectedPath = appliedPath;
    clearWikiEditorMode();
    return out;
  }, (out) => {
    if (String(out?.status || '').toLowerCase() === 'conflict' || Array.isArray(out?.conflicts) && out.conflicts.length) return '';
    return editableMaterialize ? 'Wiki 초안을 반영했습니다.' : `Wiki ${formatNumber(includedItemIds.length)}개 변경을 적용했습니다.`;
  });
}

async function rejectWikiChangeSet(changeSetId) {
  const changeSet = findWikiChangeSet(changeSetId);
  if (!changeSet || typeof window.appApi?.wikiRejectChangeSet !== 'function') {
    showIngestNotice('거절할 변경 세트를 찾을 수 없습니다.', 'warning');
    return;
  }
  if (!window.confirm('이 Wiki 변경 초안 전체를 거절할까요?')) return;
  await runWikiAction(async () => {
    const out = await window.appApi.wikiRejectChangeSet({ changeSetId: changeSet.id });
    state.wikiChangeSets = (state.wikiChangeSets || []).filter((row) => String(row?.id || '') !== String(changeSet.id));
    Object.keys(state.wikiMaterializedDocs || {}).forEach((key) => {
      if (normalizeWikiChangeSet(state.wikiMaterializedDocs[key])?.id === changeSet.id) delete state.wikiMaterializedDocs[key];
    });
    Object.keys(state.wikiAiDrafts || {}).forEach((key) => {
      if (normalizeWikiChangeSet(state.wikiAiDrafts[key])?.id === changeSet.id) delete state.wikiAiDrafts[key];
    });
    state.wikiMaterializeDraftsById = clearMaterializeDraft(state.wikiMaterializeDraftsById, changeSet.id);
    return out;
  }, 'Wiki 변경 초안을 거절했습니다.');
}

async function draftWikiEditWithLlm(docPath) {
  const pathValue = String(docPath || '').trim();
  const instruction = window.prompt('이 Wiki를 어떻게 수정할까요?\n현재 Wiki와 연결 Source를 함께 읽고 변경 초안을 만듭니다.', 'Source의 최신 내용에 맞게 정확성과 구조를 개선해줘.');
  if (!instruction?.trim()) return;
  if (typeof window.appApi?.wikiDraftEditWithLlm !== 'function') {
    showIngestNotice('AI Wiki 수정 API를 사용할 수 없습니다.', 'danger');
    return;
  }
  await withUiBusy(async () => {
    try {
      showIngestNotice('기존 Wiki와 Source를 바탕으로 AI 변경 초안을 만들고 있습니다.', 'warning');
      const out = await window.appApi.wikiDraftEditWithLlm({ path: pathValue, instruction: instruction.trim() });
      const changeSet = rememberWikiChangeSet(out);
      if (!changeSet) throw new Error('AI가 적용 가능한 변경 세트를 반환하지 않았습니다.');
      await hydrateWikiChangeSetCurrentDocs(changeSet);
      state.wikiAiDrafts = { ...(state.wikiAiDrafts || {}), [pathValue]: out };
      showIngestNotice('AI 수정 초안이 준비됐습니다. 기존 Wiki와 비교해 승인하세요.', 'good');
      renderKnowledgeWorkbench();
    } catch (err) {
      showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
    }
  });
}

async function loadWikiRevisions(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue || typeof window.appApi?.wikiListRevisions !== 'function') return;
  state.wikiRevisionLoadingPaths = { ...(state.wikiRevisionLoadingPaths || {}), [pathValue]: true };
  renderKnowledgeWorkbench();
  try {
    const out = await window.appApi.wikiListRevisions({ path: pathValue });
    state.wikiRevisionsByPath = { ...(state.wikiRevisionsByPath || {}), [pathValue]: out };
  } catch (err) {
    showIngestNotice(`Revision 기록을 불러오지 못했습니다: ${err.message}`, 'danger');
  } finally {
    delete state.wikiRevisionLoadingPaths[pathValue];
    renderKnowledgeWorkbench();
  }
}

async function runWikiLint(docPath) {
  const pathValue = String(docPath || '').trim();
  if (!pathValue || typeof window.appApi?.wikiRunLint !== 'function') return;
  state.wikiLintLoadingPaths = { ...(state.wikiLintLoadingPaths || {}), [pathValue]: true };
  renderKnowledgeWorkbench();
  try {
    const doc = wikiDocByPath(pathValue);
    const out = await window.appApi.wikiRunLint({
      path: pathValue,
      paths: [pathValue],
      layer: doc?.layer === 'raw' ? 'raw' : 'wiki'
    });
    state.wikiLintByPath = { ...(state.wikiLintByPath || {}), [pathValue]: out };
    const count = wikiLintFindings(out).length;
    showIngestNotice(count ? `Wiki lint에서 ${formatNumber(count)}개 항목을 찾았습니다.` : 'Wiki lint를 통과했습니다.', count ? 'warning' : 'good');
  } catch (err) {
    showIngestNotice(`Wiki lint 실패: ${err.message}`, 'danger');
  } finally {
    delete state.wikiLintLoadingPaths[pathValue];
    renderKnowledgeWorkbench();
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

  const workspaceViewHost = document.getElementById('view-workspace');
  workspaceViewHost.addEventListener('click', async (event) => {
    const threadNavigationTarget = event.target.closest('#newThreadBtn, #threadList [data-thread-id]');
    if (threadNavigationTarget && (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0)) {
      showChatNotice(state.sending ? '응답이 끝난 뒤 스레드를 변경할 수 있습니다.' : '첨부 처리가 끝난 뒤 스레드를 변경할 수 있습니다.', 'warning');
      return;
    }
    if (event.target.closest('#newThreadBtn')) {
      state.historyRefreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
      state.threadId = createNewThreadId();
      state.messages = [];
      state.chatDraft = '';
      state.chatAttachments = [];
      clearPendingStream();
      renderWorkspaceSidebar();
      renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
      renderStatusSummary();
      showChatNotice(`새 스레드 생성: ${state.threadId}`, 'neutral');
      focusElementWithoutScroll(workspacePromptElement());
      await persistActiveThreadId(state.threadId);
      return;
    }

    const button = event.target.closest('#threadList [data-thread-id]');
    if (!button) return;
    const nextThreadId = String(button.dataset.threadId || '').trim();
    if (!nextThreadId || nextThreadId === state.threadId) return;
    state.historyRefreshGeneration = Math.max(0, Number(state.historyRefreshGeneration || 0)) + 1;
    state.threadId = nextThreadId;
    const current = state.threads.find((row) => row.threadId === state.threadId);
    state.messages = current ? current.messages : [];
    state.chatAttachments = [];
    clearPendingStream();
    renderWorkspaceSidebar();
    renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
    renderStatusSummary();
    await persistActiveThreadId(state.threadId);
  });
  workspaceViewHost.addEventListener('input', (event) => {
    if (event.target?.id !== 'threadSearch') return;
    state.threadQuery = event.target.value || '';
    renderWorkspaceSidebar();
  });

  document.getElementById('workspaceModelSelect').addEventListener('change', (event) => {
    state.model = String(event.target.value || '').trim() || fallbackModelId();
    syncChatControls();
  });
  document.getElementById('sessionRagEnabled').addEventListener('change', (event) => {
    state.ragEnabled = Boolean(event.target.checked);
    if (!state.ragEnabled) {
      state.ragSearchDebug = null;
      state.ragSearchDebugRequestId = '';
    }
    syncChatControls();
    renderStatusSummary();
  });
  document.getElementById('sessionStream').addEventListener('change', (event) => {
    state.stream = Boolean(event.target.checked);
    syncChatControls();
  });
  document.getElementById('sessionDocTopK').addEventListener('change', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    syncChatControls();
  });
  document.getElementById('sessionDocTopK').addEventListener('input', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    renderWorkspaceTuningUi();
    renderStatusSummary();
  });
  document.getElementById('sessionDocTopKRange').addEventListener('input', (event) => {
    state.docTopK = normalizeSessionTuningValue(event.target.value, state.docTopK);
    syncChatControls();
  });
  document.getElementById('refreshModelListBtn').addEventListener('click', () => {
    refreshRuntimeModels().catch((err) => {
      state.modelOptionsError = err.message;
      renderModelSelect();
    });
  });
  const workspaceStatusToggle = document.getElementById('toggleWorkspaceStatusBtn');
  if (workspaceStatusToggle) {
    workspaceStatusToggle.addEventListener('click', () => {
      state.workspaceStatusExpanded = !state.workspaceStatusExpanded;
      syncWorkspaceStatusPanel();
    });
  }
  document.getElementById('toggleWorkspaceChatControlsBtn').addEventListener('click', () => {
    state.workspaceChatControlsExpanded = !workspaceChatControlsExpanded();
    renderWorkspaceModeUi();
  });
  document.getElementById('sendChatBtn').addEventListener('click', () => {
    if (state.sending) {
      cancelActiveChat();
      return;
    }
    sendChat();
  });
  document.getElementById('attachChatImageBtn')?.addEventListener('click', () => {
    if (state.sending || Number(state.chatAttachmentPendingCount || 0) > 0) return;
    document.getElementById('chatFileInput')?.click();
  });
  document.getElementById('chatFileInput')?.addEventListener('change', (event) => {
    const files = event.target?.files;
    void addChatAttachmentFiles(files);
    if (event.target) event.target.value = '';
  });
  document.getElementById('chatAttachmentPreview')?.addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-chat-attachment-remove]');
    if (!removeButton) return;
    removeChatAttachment(removeButton.dataset.chatAttachmentRemove);
  });
  document.getElementById('clearChatPromptBtn').addEventListener('click', () => {
    if (Number(state.chatAttachmentPendingCount || 0) > 0) return;
    const promptEl = workspacePromptElement();
    if (!promptEl) return;
    setActiveWorkspacePromptValue('');
    state.chatAttachments = [];
    renderChatAttachmentPreview();
    promptEl.value = '';
    resizeWorkspacePrompt();
    promptEl.focus();
  });
  document.getElementById('chatPrompt').addEventListener('input', (event) => {
    setActiveWorkspacePromptValue(event.target.value || '');
    resizeWorkspacePrompt();
  });
  document.getElementById('chatPrompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      if (state.sending) return;
      sendChat();
    }
  });
  document.getElementById('chatPrompt')?.addEventListener('paste', (event) => {
    if (currentWorkspaceMode() !== 'chat' || state.sending) return;
    const files = chatAttachmentFilesFromClipboard(event.clipboardData);
    if (!files.length) return;
    event.preventDefault();
    void addChatAttachmentFiles(files);
  });
  document.getElementById('chatMessages').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  document.getElementById('chatMessages').addEventListener('click', (event) => {
    const saveWikiButton = event.target.closest('[data-chat-save-wiki]');
    if (!saveWikiButton) return;
    const index = Number(saveWikiButton.dataset.chatSaveWiki || -1);
    const combined = [...state.messages, ...pendingMessagesForThread(state.threadId)];
    const message = Number.isFinite(index) && index >= 0 ? combined[index] : null;
    if (!message || message.role !== 'assistant' || message.streaming) {
      showChatNotice('Wiki에 저장할 완료된 Assistant 답변을 찾을 수 없습니다.', 'warning');
      return;
    }
    void showChatWikiDraftModal(message);
  });
  document.getElementById('view-workspace').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  window.addEventListener('resize', () => {
    renderWorkspaceModeUi();
    resizeWorkspacePrompt();
    resizeAgenticPrompt();
  });
  window.addEventListener('beforeunload', (event) => {
    if (
      !hasDirtyWikiSourceDrafts()
      && !wikiEditorFormIsDirty()
      && !hasDirtyMaterializeDrafts(state.wikiMaterializeDraftsById)
    ) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('chat:citation-click', (event) => {
    void handleChatCitationClick(event);
  });
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.addEventListener('click', () => applySessionPreset(button.dataset.sessionPreset));
  });

  const knowledgeView = document.getElementById('view-knowledge');
  knowledgeView.addEventListener('scroll', handleKnowledgeTreeScroll, { passive: true, capture: true });
  knowledgeView.addEventListener('toggle', (event) => {
    const menu = event.target?.closest?.('.wiki-tree-action-menu');
    if (!menu?.open) return;
    knowledgeView.querySelectorAll('.wiki-tree-action-menu[open]').forEach((other) => {
      if (other !== menu) other.open = false;
    });
  }, true);
  knowledgeView.addEventListener('input', (event) => {
    if (event.target.id === 'wikiFolderDraftName') {
      state.wikiFolderDraft = {
        ...(state.wikiFolderDraft || {}),
        name: event.target.value || ''
      };
      const target = document.getElementById('wikiFolderDraftTargetPath');
      if (target) target.value = wikiFolderDraftTargetPath(state.wikiFolderDraft);
      return;
    }
    const changeSetEditor = event.target.closest?.('[data-wiki-change-set-editor]');
    if (changeSetEditor && event.target.matches?.(
      '[data-wiki-change-set-title], [data-wiki-change-set-summary], [data-wiki-change-set-tags], [data-wiki-change-set-body]'
    )) {
      collectWikiChangeSetDraft(changeSetEditor.dataset.wikiChangeSetEditor || '');
      if (event.target.matches('[data-wiki-change-set-body]')) {
        renderWikiChangeSetPreview(changeSetEditor.querySelector('[data-wiki-change-set-preview]'));
      }
      return;
    }
    if (event.target.matches?.('[data-wiki-source-body], #wikiDetailBody, #wikiRawBody')) {
      updateWikiRawBodySizeMeter(event.target);
    }
    const sourceBodyEditor = event.target.closest?.('[data-wiki-source-body]');
    if (sourceBodyEditor) {
      const rawPath = String(sourceBodyEditor.dataset.wikiSourceBody || '').trim();
      rememberWikiSourceDraft(rawPath, sourceBodyEditor.value || '');
      syncWikiSourceDirtyUi(rawPath);
    } else if (event.target.id === 'wikiDetailBody') {
      const editingDoc = wikiDocByPath(state.wikiEditingPath || state.wikiSelectedPath);
      if (editingDoc?.layer === 'raw' && editingDoc?.path) {
        rememberWikiSourceDraft(editingDoc.path, event.target.value || '');
        syncWikiSourceDirtyUi(editingDoc.path);
      }
    }
    if (event.target.matches?.('[id^="wikiDetail"]')) rememberWikiEditorDraftFromForm();
    const wikiFieldMap = {
      wikiRawSearch: 'wikiRawSearchDraft',
      wikiDocSearch: 'wikiDocSearchDraft',
      wikiSearchScope: 'wikiSearchScope',
      wikiCategoryFilter: 'wikiCategoryFilter',
      wikiSourceFilter: 'wikiSourceFilter',
      wikiSortMode: 'wikiSortMode',
      wikiRawTitle: 'wikiRawTitle',
      wikiRawTags: 'wikiRawTags',
      wikiRawSummary: 'wikiRawSummary',
      wikiRawBody: 'wikiRawBody',
      wikiImportFolderPath: 'wikiImportFolderPath',
      wikiImportTargetPath: 'wikiImportTargetPath'
    };
    const wikiStateKey = wikiFieldMap[event.target.id];
    if (wikiStateKey) {
      state[wikiStateKey] = event.target.value || '';
      if (['wikiRawSearch', 'wikiDocSearch', 'wikiSearchScope', 'wikiCategoryFilter', 'wikiSourceFilter', 'wikiSortMode'].includes(wikiStateKey)) {
        renderKnowledgeWorkbench();
      }
      return;
    }
  });

  knowledgeView.addEventListener('change', (event) => {
    if (event.target.matches?.('[id^="wikiDetail"]')) rememberWikiEditorDraftFromForm();
    if (![
      'wikiSearchScope',
      'wikiCategoryFilter',
      'wikiSourceFilter',
      'wikiSortMode',
      'wikiImportTargetMode',
      'wikiImportConflictPolicy'
    ].includes(event.target.id)) return;
    if (event.target.id === 'wikiSearchScope') state.wikiSearchScope = event.target.value || 'all';
    if (event.target.id === 'wikiCategoryFilter') state.wikiCategoryFilter = event.target.value || 'all';
    if (event.target.id === 'wikiSourceFilter') state.wikiSourceFilter = event.target.value || 'all';
    if (event.target.id === 'wikiSortMode') state.wikiSortMode = event.target.value || 'sidebar';
    if (event.target.id === 'wikiImportTargetMode') state.wikiImportTargetMode = event.target.value || 'folder_name';
    if (event.target.id === 'wikiImportConflictPolicy') state.wikiImportConflictPolicy = event.target.value || 'skip';
    if (['wikiSearchScope', 'wikiCategoryFilter', 'wikiSourceFilter', 'wikiSortMode'].includes(event.target.id)) {
      state.wikiSelectedPath = '';
    }
    renderKnowledgeWorkbench();
  });

  knowledgeView.addEventListener('change', (event) => {
    const omissionCheckbox = event.target.closest?.('[data-wiki-coverage-omission]');
    if (omissionCheckbox) {
      const changeSet = findWikiChangeSet(omissionCheckbox.dataset.wikiChangeSetId || '');
      if (!changeSet || isSingleMaterializeChangeSet(changeSet)) return;
      state.wikiChangeSetAcceptedOmissionsById = setWikiChangeSetOmissionAccepted(
        state.wikiChangeSetAcceptedOmissionsById,
        changeSet,
        omissionCheckbox.dataset.wikiCoverageOmission || '',
        omissionCheckbox.checked
      );
      omissionCheckbox.closest('.wiki-coverage-omission')?.classList.toggle('accepted', omissionCheckbox.checked);
      const review = omissionCheckbox.closest('[data-wiki-change-set-review]');
      const applyButton = review?.querySelector('[data-wiki-apply-change-set]');
      const footerCopy = review?.querySelector('.wiki-change-set-footer .panel-copy');
      const status = String(changeSet.status || 'draft').toLowerCase();
      const coverageBlockReason = wikiChangeSetCoverageBlockReason(changeSet, {
        includedById: state.wikiChangeSetIncludedById,
        acceptedOmissionsById: state.wikiChangeSetAcceptedOmissionsById
      });
      if (applyButton) {
        applyButton.disabled = status === 'conflict' || Boolean(coverageBlockReason);
        applyButton.textContent = status === 'conflict' ? '새 초안 필요' : coverageBlockReason ? '검토 완료 필요' : '변경 적용';
      }
      if (footerCopy && status !== 'conflict') {
        footerCopy.textContent = coverageBlockReason || '원본 반영 검사를 통과한 선택 문서만 원자적으로 적용합니다.';
      }
      return;
    }
    const changeSetCheckbox = event.target.closest?.('[data-wiki-change-set-include]');
    if (!changeSetCheckbox) return;
    const changeSet = findWikiChangeSet(changeSetCheckbox.dataset.wikiChangeSetId || '');
    if (!changeSet || isSingleMaterializeChangeSet(changeSet)) return;
    state.wikiChangeSetIncludedById = setWikiChangeSetItemIncluded(
      state.wikiChangeSetIncludedById,
      changeSet,
      changeSetCheckbox.dataset.wikiChangeSetInclude || '',
      changeSetCheckbox.checked
    );
    renderKnowledgeWorkbench();
  });

  knowledgeView.addEventListener('change', (event) => {
    const select = event.target.closest('[data-wiki-linked-page-select]');
    if (!select) return;
    const wikiPath = String(select.value || '').trim();
    if (!wikiPath) return;
    if (!confirmWikiSourceNavigation(wikiPath)) {
      select.value = '';
      return;
    }
    state.knowledgeTab = 'wiki';
    state.wikiSelectedPath = wikiPath;
    clearWikiEditorMode();
    if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
    renderKnowledgeWorkbench();
    void loadWikiDocDetail(wikiPath)
      .catch(() => null)
      .then(() => renderKnowledgeWorkbench());
  });

  knowledgeView.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-wiki-select-move-doc]');
    if (checkbox) {
      setWikiMoveDocSelected(checkbox.dataset.wikiSelectMoveDoc || '', checkbox.checked);
      renderKnowledgeWorkbench();
      return;
    }
    const bulkTarget = event.target.closest('[data-wiki-bulk-move-target]');
    if (bulkTarget) {
      const layer = wikiTreeLayer(bulkTarget.dataset.wikiBulkMoveTarget || state.knowledgeTab);
      state.wikiBulkMoveTargetByLayer = {
        ...(state.wikiBulkMoveTargetByLayer || {}),
        [layer]: String(bulkTarget.value || layer).trim() || layer
      };
      renderKnowledgeWorkbench();
      return;
    }
    const folderMoveTarget = event.target.closest('[data-wiki-folder-move-target]');
    if (folderMoveTarget && state.wikiFolderMoveDraft) {
      state.wikiFolderMoveDraft = {
        ...state.wikiFolderMoveDraft,
        targetParentPath: String(folderMoveTarget.value || state.wikiFolderMoveDraft.layer || 'wiki').trim()
      };
      renderKnowledgeWorkbench();
    }
  });

  knowledgeView.addEventListener('change', (event) => {
    const select = event.target.closest('[data-wiki-move-doc-folder]');
    if (!select) return;
    const docPath = select.dataset.wikiMoveDocFolder || '';
    const folderPath = String(select.value || '').trim();
    const doc = wikiDocByPath(docPath);
    if (!doc || !folderPath) return;
    const nextPath = `${folderPath.replace(/\/+$/g, '')}/${wikiDocFileName(doc)}`;
    if (nextPath === doc.path) return;
    void runWikiAction(async () => {
      const out = await window.appApi.wikiMoveDoc({
        path: doc.path,
        newPath: nextPath,
        title: doc.title || wikiDocFileName(doc),
        type: doc.type || (doc.layer === 'raw' ? 'source' : wikiTypeFromPath(nextPath)),
        category: doc.category || wikiTypeFromPath(nextPath),
        sortOrder: wikiSortOrder(doc)
      });
      if (out?.path) state.wikiSelectedPath = out.path;
      return out;
    }, '폴더로 이동했습니다.', {
      refresh: (out) => refreshWikiStateAfterDocMove(doc.path, out?.path || nextPath, out, { layer: doc.layer || 'wiki' })
    });
  });

  knowledgeView.addEventListener('keydown', (event) => {
    if (['wikiRawSearch', 'wikiDocSearch'].includes(event.target.id) && event.key === 'Enter') {
      if (event.isComposing || Number(event.keyCode) === 229) return;
      event.preventDefault();
      const rawSearch = event.target.id === 'wikiRawSearch';
      const draftKey = rawSearch ? 'wikiRawSearchDraft' : 'wikiDocSearchDraft';
      const searchKey = rawSearch ? 'wikiRawSearch' : 'wikiDocSearch';
      state[draftKey] = event.target.value || '';
      state[searchKey] = state[draftKey];
      state.wikiSelectedPath = '';
      renderKnowledgeWorkbench();
      return;
    }
    if (event.target.id === 'wikiFolderDraftName') {
      if (event.key === 'Enter') {
        event.preventDefault();
        document.querySelector('[data-wiki-folder-draft-save]')?.click();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        document.querySelector('[data-wiki-folder-draft-cancel]')?.click();
      }
      return;
    }
    const treeItem = event.target.closest?.('.wiki-tree-list [role="treeitem"]');
    if (treeItem) {
      const tree = treeItem.closest('.wiki-tree-list');
      const visibleItems = [...(tree?.querySelectorAll('[role="treeitem"]') || [])]
        .filter((item) => item.getClientRects().length > 0);
      const index = visibleItems.indexOf(treeItem);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const nextIndex = event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? visibleItems.length - 1
            : Math.max(0, Math.min(visibleItems.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
        visibleItems[nextIndex]?.focus();
        return;
      }
      if (event.key === 'ArrowRight' && treeItem.matches('[data-wiki-toggle-tree]')) {
        event.preventDefault();
        if (treeItem.getAttribute('aria-expanded') === 'false') {
          treeItem.click();
        } else {
          treeItem.closest('.wiki-tree-folder')?.querySelector('.wiki-tree-children [role="treeitem"]')?.focus();
        }
        return;
      }
      if (event.key === 'ArrowLeft' && treeItem.matches('[data-wiki-toggle-tree]')) {
        event.preventDefault();
        if (treeItem.getAttribute('aria-expanded') === 'true') {
          treeItem.click();
        } else {
          treeItem.closest('.wiki-tree-children')?.closest('.wiki-tree-folder')?.querySelector(':scope > .wiki-tree-folder-head')?.focus();
        }
        return;
      }
    }
    const editor = event.target.closest('.knowledge-chip-editor');
    if (!editor) return;
    if (event.key !== 'Enter' && event.key !== ',') return;
    event.preventDefault();
    const targetId = editor.dataset.chipEditorFor || '';
    const hidden = document.getElementById(targetId);
    if (!hidden) return;
    const next = parseDelimitedValues(`${hidden.value},${editor.value}`, chipFieldLimitForId(targetId));
    hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
    const list = editor.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
    if (list) {
      list.innerHTML = renderChipItemsHtml(targetId, next);
    }
    editor.value = '';
  });

  knowledgeView.addEventListener('focusout', (event) => {
    const editor = event.target.closest('.knowledge-chip-editor');
    if (!editor || !editor.value.trim()) return;
    const targetId = editor.dataset.chipEditorFor || '';
    const hidden = document.getElementById(targetId);
    if (!hidden) return;
    const next = parseDelimitedValues(`${hidden.value},${editor.value}`, chipFieldLimitForId(targetId));
    hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
    const list = editor.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
    if (list) {
      list.innerHTML = renderChipItemsHtml(targetId, next);
    }
    editor.value = '';
  });

  knowledgeView.addEventListener('click', (event) => {
    if (!event.target.closest?.('.wiki-tree-action-menu')) {
      knowledgeView.querySelectorAll('.wiki-tree-action-menu[open]').forEach((menu) => {
        menu.open = false;
      });
    }
    const wikiSelectionModeButton = event.target.closest('[data-wiki-toggle-selection-mode]');
    if (wikiSelectionModeButton) {
      const layer = wikiTreeLayer(wikiSelectionModeButton.dataset.wikiToggleSelectionMode || state.knowledgeTab);
      const active = !wikiSelectionModeEnabled(layer);
      state.wikiSelectionModeByLayer = {
        ...(state.wikiSelectionModeByLayer || {}),
        [layer]: active
      };
      if (!active) {
        state.wikiMoveSelectedPaths = (Array.isArray(state.wikiMoveSelectedPaths) ? state.wikiMoveSelectedPaths : [])
          .filter((pathValue) => wikiPathLayer(pathValue, layer) !== layer);
      }
      renderKnowledgeWorkbench();
      return;
    }
    const wikiTreeLoadMoreButton = event.target.closest('[data-wiki-tree-load-more]');
    if (wikiTreeLoadMoreButton) {
      void loadMoreWikiTreeDocs(
        wikiTreeLoadMoreButton.dataset.wikiTreeLayer || wikiTreeLayer(state.knowledgeTab),
        wikiTreeLoadMoreButton.dataset.wikiTreeLoadMore || ''
      );
      return;
    }

    const wikiRefreshButton = event.target.closest('[data-wiki-refresh]');
    if (wikiRefreshButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      void runWikiAction(async () => ({ ok: true, ...(await refreshWikiState()) }), 'LLM Wiki 상태를 새로고침했습니다.');
      return;
    }

    const wikiNewPageButton = event.target.closest('[data-wiki-new-page]');
    if (wikiNewPageButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = 'wiki';
      state.wikiEditorMode = 'create';
      state.wikiEditingPath = '';
      clearWikiEditorBaseline();
      state.wikiCreateDraft = {
        layer: 'wiki',
        type: 'concept',
        category: 'concept',
        path: 'wiki/',
        title: '',
        summary: '',
        tags: [],
        body_markdown: '# 새 Wiki\n\n',
        management_mode: 'human_curated',
        revision: 1
      };
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const wikiEditSchemaButton = event.target.closest('[data-wiki-edit-schema]');
    if (wikiEditSchemaButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      void withUiBusy(async () => {
        const schema = await loadWikiDocDetail('schema.md');
        if (!schema) throw new Error('schema.md를 찾을 수 없습니다.');
        state.knowledgeTab = 'wiki';
        state.wikiSelectedPath = 'schema.md';
        state.wikiEditorMode = 'edit';
        state.wikiEditingPath = 'schema.md';
        clearWikiEditorBaseline();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Schema 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiOpenSystemDocButton = event.target.closest('[data-wiki-open-system-doc]');
    if (wikiOpenSystemDocButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      const systemPath = String(wikiOpenSystemDocButton.dataset.wikiOpenSystemDoc || '').trim();
      if (!['index.md', 'log.md'].includes(systemPath)) return;
      void withUiBusy(async () => {
        const doc = await loadWikiDocDetail(systemPath);
        if (!doc) throw new Error(`${systemPath}를 찾을 수 없습니다.`);
        state.knowledgeTab = 'wiki';
        state.wikiSelectedPath = systemPath;
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`System 문서 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiOpenChangeSetButton = event.target.closest('[data-wiki-open-change-set]');
    if (wikiOpenChangeSetButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      void openWikiChangeSet(wikiOpenChangeSetButton.dataset.wikiOpenChangeSet || '');
      return;
    }

    const wikiApplyChangeSetButton = event.target.closest('[data-wiki-apply-change-set]');
    if (wikiApplyChangeSetButton) {
      void applyWikiChangeSet(wikiApplyChangeSetButton.dataset.wikiApplyChangeSet || '');
      return;
    }

    const wikiRejectChangeSetButton = event.target.closest('[data-wiki-reject-change-set]');
    if (wikiRejectChangeSetButton) {
      void rejectWikiChangeSet(wikiRejectChangeSetButton.dataset.wikiRejectChangeSet || '');
      return;
    }

    const wikiAiEditButton = event.target.closest('[data-wiki-ai-edit]');
    if (wikiAiEditButton) {
      void draftWikiEditWithLlm(wikiAiEditButton.dataset.wikiAiEdit || '');
      return;
    }

    const wikiShowRevisionsButton = event.target.closest('[data-wiki-show-revisions]');
    if (wikiShowRevisionsButton) {
      void loadWikiRevisions(wikiShowRevisionsButton.dataset.wikiShowRevisions || '');
      return;
    }

    const wikiRestoreRevisionButton = event.target.closest('[data-wiki-restore-revision]');
    if (wikiRestoreRevisionButton) {
      const pathValue = String(wikiRestoreRevisionButton.dataset.wikiRestoreRevision || '').trim();
      const revision = Number(wikiRestoreRevisionButton.dataset.wikiRevision || 0);
      const revisionId = String(wikiRestoreRevisionButton.dataset.wikiRevisionId || '').trim();
      if (!pathValue || (!revision && !revisionId) || typeof window.appApi?.wikiRestoreRevision !== 'function') return;
      if (!confirmWikiSourceNavigation('', { force: true, path: pathValue })) return;
      if (!window.confirm(`${pathValue}를 revision ${revision || revisionId} 상태로 복원할까요? 현재 내용도 새 revision으로 보존됩니다.`)) return;
      void runWikiAction(async () => {
        let currentDoc = wikiDocByPath(pathValue);
        if (!String(currentDoc?.content_hash || currentDoc?.contentHash || '')) {
          currentDoc = await loadWikiDocDetail(pathValue) || currentDoc;
        }
        const out = await window.appApi.wikiRestoreRevision({
          path: pathValue,
          revision,
          revisionId,
          baseContentHash: String(currentDoc?.content_hash || currentDoc?.contentHash || ''),
          changeSummary: `restore ${currentDoc?.layer === 'raw' ? 'source ' : ''}revision ${revision || revisionId}`
        });
        delete state.wikiRevisionsByPath?.[pathValue];
        state.wikiSelectedPath = out?.path || pathValue;
        clearWikiEditorMode();
        return out;
      }, `revision ${revision || revisionId}을 복원했습니다.`);
      return;
    }

    const wikiOpenLintFindingButton = event.target.closest('[data-wiki-open-lint-finding]');
    if (wikiOpenLintFindingButton) {
      const findingPath = String(wikiOpenLintFindingButton.dataset.wikiOpenLintFinding || '').trim();
      if (!findingPath || !confirmWikiSourceNavigation(findingPath)) return;
      void withUiBusy(async () => {
        const findingDoc = await loadWikiDocDetail(findingPath);
        if (!findingDoc) throw new Error(`문서를 찾을 수 없습니다: ${findingPath}`);
        state.knowledgeTab = findingDoc.layer === 'raw' ? 'raw' : 'wiki';
        state.wikiSelectedPath = findingPath;
        clearWikiEditorMode();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Lint 문서 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiRunLintButton = event.target.closest('[data-wiki-run-lint]');
    if (wikiRunLintButton) {
      void runWikiLint(wikiRunLintButton.dataset.wikiRunLint || '');
      return;
    }

    const wikiClearMoveSelectionButton = event.target.closest('[data-wiki-clear-move-selection]');
    if (wikiClearMoveSelectionButton) {
      clearWikiMoveSelection(wikiClearMoveSelectionButton.dataset.wikiClearMoveSelection || state.knowledgeTab);
      renderKnowledgeWorkbench();
      return;
    }

    const wikiBulkMoveButton = event.target.closest('[data-wiki-bulk-move]');
    if (wikiBulkMoveButton) {
      const layer = wikiTreeLayer(wikiBulkMoveButton.dataset.wikiBulkMove || state.knowledgeTab);
      const docs = selectedWikiMoveDocs(layer);
      const paths = docs.map((row) => String(row.path || '')).filter(Boolean);
      const targetFolder = String(state.wikiBulkMoveTargetByLayer?.[layer] || layer).trim() || layer;
      if (!paths.length) {
        showIngestNotice('이동할 문서를 선택하세요.', 'warning');
        return;
      }
      void runWikiAction(async () => {
        const out = await window.appApi.wikiBulkMoveDocs({ layer, paths, targetFolder });
        clearWikiMoveSelection(layer);
        if (out?.moved?.[0]?.path) state.wikiSelectedPath = out.moved[0].path;
        return out;
      }, (out) => `문서 ${formatNumber(out?.movedCount || out?.moved?.length || 0)}개를 이동했습니다.`, {
        refresh: (out) => refreshWikiStateAfterDocBulkMove(paths, out?.moved || [], { layer })
      });
      return;
    }

    const wikiBulkDeleteButton = event.target.closest('[data-wiki-bulk-delete]');
    if (wikiBulkDeleteButton) {
      const layer = wikiTreeLayer(wikiBulkDeleteButton.dataset.wikiBulkDelete || state.knowledgeTab);
      const docs = selectedWikiDeleteDocs(layer);
      const paths = docs.map((row) => String(row.path || '')).filter(Boolean);
      if (!paths.length) {
        showIngestNotice('삭제할 Wiki를 선택하세요.', 'warning');
        return;
      }
      if (!window.confirm(`선택한 Wiki ${formatNumber(paths.length)}개를 삭제할까요?`)) return;
      void runWikiAction(async () => {
        const out = await window.appApi.wikiBulkDeleteDocs({ paths });
        clearWikiMoveSelection(layer);
        if (paths.includes(String(state.wikiSelectedPath || ''))) {
          state.wikiSelectedPath = '';
        }
        clearWikiEditorMode();
        return out;
      }, (out) => `Wiki ${formatNumber(out?.deletedCount || out?.deleted?.length || 0)}개를 삭제했습니다.`, {
        refresh: () => refreshWikiStateAfterDocBulkDelete(paths, { layer })
      });
      return;
    }

    const wikiJobCancelButton = event.target.closest('[data-job-cancel]');
    if (wikiJobCancelButton) {
      void cancelSelectedJob(wikiJobCancelButton.dataset.jobCancel || '');
      return;
    }

    const kbExportZipButton = event.target.closest('[data-kb-export-zip]');
    if (kbExportZipButton) {
      if (typeof window.appApi.selectSaveFile !== 'function' || typeof window.appApi.wikiExportKbZip !== 'function') {
        showIngestNotice('KB ZIP 내보내기 API를 사용할 수 없습니다.', 'danger');
        return;
      }
      void withUiBusy(async () => {
        const stamp = new Date().toISOString().slice(0, 10);
        const picked = await window.appApi.selectSaveFile({
          title: 'KB ZIP 내보내기',
          buttonLabel: '내보내기',
          defaultPath: `personal-archive-kb-${stamp}.zip`,
          filters: [{ name: 'ZIP files', extensions: ['zip'] }]
        });
        if (picked?.canceled || !picked?.path) return;
        const out = await window.appApi.wikiExportKbZip({ zipPath: picked.path });
        showIngestNotice(`KB ZIP을 내보냈습니다. ${formatNumber(out?.docCount || 0)}개 문서`, 'good');
        renderKbZipStatus();
      }).catch((err) => {
        showIngestNotice(`KB ZIP 내보내기에 실패했습니다. ${err.message}`, 'danger');
      });
      return;
    }

    const kbImportZipButton = event.target.closest('[data-kb-import-zip]');
    if (kbImportZipButton) {
      if (typeof window.appApi.selectFile !== 'function' || typeof window.appApi.startWikiKbImportJob !== 'function') {
        showIngestNotice('KB ZIP 가져오기 API를 사용할 수 없습니다.', 'danger');
        return;
      }
      void (async () => {
        try {
          const picked = await window.appApi.selectFile({
            title: 'KB ZIP 가져오기',
            buttonLabel: '가져오기',
            filters: [{ name: 'ZIP files', extensions: ['zip'] }]
          });
          if (picked?.canceled || !picked?.path) return;
          const out = await window.appApi.startWikiKbImportJob({
            zipPath: picked.path,
            conflictPolicy: 'overwrite'
          });
          state.wikiKbImportJobId = String(out?.job_id || '');
          showIngestNotice('KB ZIP 가져오기를 시작했습니다.', 'good');
          await refreshJobs();
          renderKnowledgeWorkbench();
        } catch (err) {
          showIngestNotice(`오류: ${wikiKbImportErrorMessage(err)}`, 'danger');
        }
      })();
      return;
    }

    const wikiImportMarkdownButton = event.target.closest('[data-wiki-import-markdown-folder]');
    if (wikiImportMarkdownButton) {
      state.knowledgeTab = 'wiki';
      state.wikiEditorMode = 'import';
      state.wikiEditingPath = '';
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const wikiImportPickFolderButton = event.target.closest('[data-wiki-import-pick-folder]');
    if (wikiImportPickFolderButton) {
      if (typeof window.appApi.selectDirectory !== 'function') {
        showIngestNotice('폴더 선택 API를 사용할 수 없습니다.', 'danger');
        return;
      }
      void (async () => {
        try {
          const out = await window.appApi.selectDirectory({
            title: 'Markdown 폴더 선택',
            buttonLabel: '가져올 폴더 선택'
          });
          if (out?.canceled || !out?.path) return;
          state.wikiImportFolderPath = String(out.path || '');
          renderKnowledgeWorkbench();
        } catch (err) {
          showIngestNotice(`오류: ${err.message}`, 'danger');
        }
      })();
      return;
    }

    const wikiImportRunButton = event.target.closest('[data-wiki-import-run]');
    if (wikiImportRunButton) {
      state.wikiImportFolderPath = document.getElementById('wikiImportFolderPath')?.value?.trim() || state.wikiImportFolderPath;
      state.wikiImportTargetMode = document.getElementById('wikiImportTargetMode')?.value || state.wikiImportTargetMode || 'folder_name';
      state.wikiImportTargetPath = document.getElementById('wikiImportTargetPath')?.value?.trim() || state.wikiImportTargetPath;
      state.wikiImportConflictPolicy = document.getElementById('wikiImportConflictPolicy')?.value || state.wikiImportConflictPolicy || 'skip';
      if (!String(state.wikiImportFolderPath || '').trim()) {
        showIngestNotice('가져올 Markdown 폴더를 선택하세요.', 'warning');
        return;
      }
      if (state.wikiImportTargetMode === 'custom' && !String(state.wikiImportTargetPath || '').trim()) {
        showIngestNotice('대상 Wiki path를 입력하세요.', 'warning');
        return;
      }
      void (async () => {
        try {
          const out = await window.appApi.startWikiImportJob({
            folderPath: state.wikiImportFolderPath,
            targetMode: state.wikiImportTargetMode,
            targetPath: state.wikiImportTargetMode === 'custom' ? state.wikiImportTargetPath : '',
            conflictPolicy: state.wikiImportConflictPolicy
          });
          state.wikiImportJobId = String(out?.job_id || '');
          showIngestNotice('Markdown 가져오기를 시작했습니다.', 'good');
          await refreshJobs();
          renderKnowledgeWorkbench();
        } catch (err) {
          showIngestNotice(`오류: ${wikiImportErrorMessage(err)}`, 'danger');
        }
      })();
      return;
    }

    const wikiTagFilterButton = event.target.closest('[data-wiki-filter-tag]');
    if (wikiTagFilterButton) {
      state.knowledgeTab = 'wiki';
      state.wikiTagFilter = wikiTagFilterButton.dataset.wikiFilterTag || '';
      state.wikiSelectedPath = '';
      renderKnowledgeWorkbench();
      return;
    }

    const wikiClearTagFilterButton = event.target.closest('[data-wiki-clear-tag-filter]');
    if (wikiClearTagFilterButton) {
      state.wikiTagFilter = '';
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFilterLoadMoreButton = event.target.closest('[data-wiki-filter-load-more]');
    if (wikiFilterLoadMoreButton) {
      const layer = wikiFilterLoadMoreButton.dataset.wikiFilterLoadMore || state.knowledgeTab;
      void loadMoreWikiFilterDocs(layer);
      return;
    }

    const wikiTreeToggleButton = event.target.closest('[data-wiki-toggle-tree]');
    if (wikiTreeToggleButton) {
      const key = wikiTreeToggleButton.dataset.wikiToggleTree || '';
      const expanded = wikiTreeToggleButton.getAttribute('aria-expanded') === 'true';
      const layer = wikiTreeToggleButton.closest('.wiki-source-stack') ? 'raw' : 'wiki';
      state.wikiTreeCollapsedPaths = {
        ...(state.wikiTreeCollapsedPaths || {}),
        [key]: expanded
      };
      renderKnowledgeWorkbench();
      if (!expanded) {
        void loadWikiTreeChildren(layer, key)
          .catch((err) => showIngestNotice(`목록 로드 실패: ${err.message}`, 'danger'));
      }
      return;
    }

    const wikiAddFolderButton = event.target.closest('[data-wiki-add-folder]');
    if (wikiAddFolderButton) {
      const parentPath = wikiAddFolderButton.dataset.wikiAddFolder || wikiAddFolderButton.dataset.wikiFolderLayer || 'wiki';
      const layer = wikiAddFolderButton.dataset.wikiFolderLayer || (String(parentPath).startsWith('raw') ? 'raw' : 'wiki');
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('create', { layer, parentPath });
      renderKnowledgeWorkbench();
      focusWikiFolderDraftName();
      return;
    }

    const wikiRenameFolderButton = event.target.closest('[data-wiki-rename-folder]');
    if (wikiRenameFolderButton) {
      const pathValue = wikiRenameFolderButton.dataset.wikiRenameFolder || '';
      const layer = wikiRenameFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      const parent = pathValue.split('/').filter(Boolean).slice(0, -1).join('/');
      const name = pathValue.split('/').filter(Boolean).pop() || '';
      state.wikiFolderMoveDraft = null;
      openWikiFolderDraft('rename', { layer, parentPath: parent || layer, path: pathValue, name });
      renderKnowledgeWorkbench();
      focusWikiFolderDraftName();
      return;
    }

    const wikiMoveFolderButton = event.target.closest('[data-wiki-move-folder]');
    if (wikiMoveFolderButton) {
      const pathValue = wikiMoveFolderButton.dataset.wikiMoveFolder || '';
      const layer = wikiMoveFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      state.wikiFolderDraft = null;
      openWikiFolderMoveDraft({ layer, path: pathValue });
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFolderDraftPanel = event.target.closest('[data-wiki-folder-draft-panel]');
    if (wikiFolderDraftPanel && !event.target.closest('button')) {
      focusWikiFolderDraftName();
      return;
    }

    const wikiFolderDraftSaveButton = event.target.closest('[data-wiki-folder-draft-save]');
    if (wikiFolderDraftSaveButton) {
      const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
      const name = document.getElementById('wikiFolderDraftName')?.value?.trim() || String(draft?.name || '').trim();
      if (!draft || !name) {
        showIngestNotice('폴더 이름을 입력하세요.', 'warning');
        return;
      }
      const nextPath = wikiFolderDraftTargetPath({ ...draft, name });
      const mode = draft.mode === 'rename' ? 'rename' : 'create';
      void runWikiAction(async () => {
        const out = mode === 'rename'
          ? await window.appApi.wikiRenameFolder({
              layer: draft.layer,
              path: draft.path,
              newPath: nextPath,
              name
            })
          : await window.appApi.wikiCreateFolder({
              layer: draft.layer,
              path: nextPath,
              name
            });
        state.wikiFolderDraft = null;
        if (mode === 'rename') {
          rewriteWikiClientPathState(draft.path, nextPath);
        }
        state.wikiTreeCollapsedPaths = {
          ...(state.wikiTreeCollapsedPaths || {}),
          [nextPath]: false
        };
        return out;
      }, mode === 'rename' ? '폴더 이름을 변경했습니다.' : '폴더를 추가했습니다.');
      return;
    }

    const wikiFolderDraftCancelButton = event.target.closest('[data-wiki-folder-draft-cancel]');
    if (wikiFolderDraftCancelButton) {
      state.wikiFolderDraft = null;
      renderKnowledgeWorkbench();
      return;
    }

    const wikiFolderMoveSaveButton = event.target.closest('[data-wiki-folder-move-save]');
    if (wikiFolderMoveSaveButton) {
      const draft = state.wikiFolderMoveDraft && typeof state.wikiFolderMoveDraft === 'object' ? state.wikiFolderMoveDraft : null;
      if (!draft?.path) {
        showIngestNotice('이동할 폴더를 선택하세요.', 'warning');
        return;
      }
      const oldPath = String(draft.path || '').trim();
      const nextPath = wikiFolderMoveTargetPath(draft);
      if (!nextPath || nextPath === oldPath) {
        showIngestNotice('다른 대상 폴더를 선택하세요.', 'warning');
        return;
      }
      void runWikiAction(async () => {
        const out = await window.appApi.wikiMoveFolder({
          layer: draft.layer,
          path: oldPath,
          targetParentPath: draft.targetParentPath
        });
        state.wikiFolderMoveDraft = null;
        rewriteWikiClientPathState(oldPath, nextPath);
        state.wikiTreeCollapsedPaths = {
          ...(state.wikiTreeCollapsedPaths || {}),
          [nextPath]: false
        };
        return out;
      }, '폴더를 이동했습니다.');
      return;
    }

    const wikiFolderMoveCancelButton = event.target.closest('[data-wiki-folder-move-cancel]');
    if (wikiFolderMoveCancelButton) {
      state.wikiFolderMoveDraft = null;
      renderKnowledgeWorkbench();
      return;
    }

    const wikiDeleteFolderButton = event.target.closest('[data-wiki-delete-folder]');
    if (wikiDeleteFolderButton) {
      const pathValue = wikiDeleteFolderButton.dataset.wikiDeleteFolder || '';
      const layer = wikiDeleteFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      const deleteCount = wikiFolderDescendantDocCount(pathValue);
      const confirmText = deleteCount > 0
        ? `${pathValue} 폴더와 하위 문서 ${formatNumber(deleteCount)}개, 하위 폴더를 모두 삭제할까요?`
        : `${pathValue} 폴더와 하위 폴더를 삭제할까요?`;
      if (!window.confirm(confirmText)) return;
      void runWikiAction(
        async () => {
          const out = await window.appApi.wikiDeleteFolder({ layer, path: pathValue });
          removeWikiClientPathState(pathValue);
          clearWikiEditorMode();
          return out;
        },
        (out) => `폴더를 삭제했습니다. 문서 ${formatNumber(out?.deletedDocs || 0)}개 삭제됨.`
      );
      return;
    }

    const wikiOpenSourceButton = event.target.closest('[data-wiki-open-source]');
    if (wikiOpenSourceButton) {
      const rawPath = wikiOpenSourceButton.dataset.wikiOpenSource || '';
      if (!rawPath) return;
      if (!confirmWikiSourceNavigation(rawPath)) return;
      state.knowledgeTab = 'raw';
      state.wikiSelectedPath = rawPath;
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(rawPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiOpenLinkedWikiButton = event.target.closest('[data-wiki-open-linked-wiki]');
    if (wikiOpenLinkedWikiButton) {
      const wikiPath = wikiOpenLinkedWikiButton.dataset.wikiOpenLinkedWiki || '';
      if (!wikiPath) return;
      if (!confirmWikiSourceNavigation(wikiPath)) return;
      state.knowledgeTab = 'wiki';
      state.wikiSelectedPath = wikiPath;
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(wikiPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiReorderButton = event.target.closest('[data-wiki-reorder-doc]');
    if (wikiReorderButton) {
      const docPath = wikiReorderButton.dataset.wikiReorderDoc || '';
      const dir = Number(wikiReorderButton.dataset.wikiReorderDir || 0);
      const doc = wikiDocByPath(docPath);
      if (!doc || !Number.isFinite(dir) || dir === 0) return;
      const category = wikiPageCategory(doc);
      const rows = wikiSortablePagesForCategory(category);
      const currentIndex = rows.findIndex((row) => row.path === docPath);
      const nextIndex = currentIndex + (dir < 0 ? -1 : 1);
      if (currentIndex < 0 || nextIndex < 0 || nextIndex >= rows.length) {
        showIngestNotice('이동할 수 있는 위치가 없습니다.', 'warning');
        return;
      }
      const nextRows = [...rows];
      const [moving] = nextRows.splice(currentIndex, 1);
      nextRows.splice(nextIndex, 0, moving);
      void runWikiAction(async () => window.appApi.wikiReorderDocs({
        items: nextRows.map((row, index) => ({
          path: row.path,
          category,
          sortOrder: (index + 1) * 10
        }))
      }), 'Sidebar 순서를 저장했습니다.');
      return;
    }

    const wikiSelectDocButton = event.target.closest('[data-wiki-select-doc]');
    if (wikiSelectDocButton) {
      const nextPath = wikiSelectDocButton.dataset.wikiSelectDoc || '';
      if (!confirmWikiSourceNavigation(nextPath)) return;
      state.wikiSelectedPath = nextPath;
      clearWikiEditorMode();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(state.wikiSelectedPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiNewRawButton = event.target.closest('[data-wiki-new-raw]');
    if (wikiNewRawButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = 'raw';
      state.wikiEditorMode = 'createRaw';
      state.wikiEditingPath = '';
      state.wikiCreateDraft = null;
      clearWikiEditorBaseline();
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const wikiAddRawButton = event.target.closest('[data-wiki-add-raw]');
    if (wikiAddRawButton) {
      void runWikiAction(async () => {
        const out = await window.appApi.wikiAddRawSource({
          title: document.getElementById('wikiRawTitle')?.value?.trim() || '',
          summary: document.getElementById('wikiRawSummary')?.value || '',
          tags: parseTags(document.getElementById('wikiRawTags')?.value || ''),
          bodyMarkdown: document.getElementById('wikiRawBody')?.value || ''
        });
        if (out?.status === 'split_required') {
          showIngestNotice('원본이 너무 큽니다. 본문을 나눠서 추가하세요.', 'warning');
        } else if (out?.path) {
          state.wikiSelectedPath = out.path;
          state.wikiRawTitle = '';
          state.wikiRawTags = '';
          state.wikiRawSummary = '';
          state.wikiRawBody = '';
        }
        return out;
      }, (out) => (out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'));
      return;
    }

    const wikiDirectPageFromSourceButton = event.target.closest('[data-wiki-direct-page-from-source]');
    if (wikiDirectPageFromSourceButton) {
      const rawPath = wikiDirectPageFromSourceButton.dataset.wikiDirectPageFromSource || '';
      const rawDoc = wikiDocByPath(rawPath);
      if (!rawDoc || rawDoc.layer !== 'raw') {
        showIngestNotice('Wiki로 추가할 원본을 찾을 수 없습니다.', 'warning');
        return;
      }
      void runWikiAction(async () => {
        if (typeof window.appApi?.wikiCreateChangeSet !== 'function') throw new Error('Wiki 변경 세트 API를 사용할 수 없습니다.');
        const savedRaw = wikiSourceDraftIsDirty(rawPath) ? await saveWikiRawSourceEditor(rawPath) : rawDoc;
        const raw = await loadWikiDocDetail(savedRaw.path || rawPath).catch(() => null) || savedRaw;
        if (!String(raw.body_markdown || raw.bodyMarkdown || '').trim()) throw new Error('본문이 비어 있는 Source는 Wiki 변경안으로 만들 수 없습니다.');
        const draft = wikiDirectCreateDraftFromSource(raw);
        let existing = wikiDocByPath(draft.path);
        if (existing?.path && typeof window.appApi?.wikiGetDoc === 'function') {
          existing = await loadWikiDocDetail(existing.path).catch(() => existing) || existing;
        }
        const provenance = wikiDirectSourceProvenance(raw, draft);
        const out = await window.appApi.wikiCreateChangeSet({
          title: existing ? `Source 기반 Wiki 갱신: ${draft.title}` : `Source 기반 Wiki 생성: ${draft.title}`,
          summary: 'LLM 호출 없이 현재 Source revision으로 만든 검토용 변경안입니다.',
          sourceRawDocId: raw.id || '',
          sourcePath: raw.path,
          sourceRevision: raw.source_revision || raw.sourceRevision || 1,
          sourceHash: raw.content_hash || raw.contentHash || '',
          provider: 'manual',
          instruction: 'Promote the reviewed Source revision into a Wiki change set.',
          documents: [{
          targetDocId: existing?.id || '',
          targetPath: draft.path,
          changeType: existing ? 'update' : 'create',
          type: draft.type || wikiTypeFromPath(draft.path),
          category: draft.category || draft.type || 'source_summary',
          sortOrder: draft.sort_order,
          title: draft.title,
          summary: draft.summary,
          tags: draft.tags,
          bodyMarkdown: draft.body_markdown,
          managementMode: existing ? wikiDocManagementMode(existing) : 'hybrid',
          claims: provenance.claims,
          evidence: provenance.evidence,
          sourceLinks: provenance.sourceLinks
          }]
        });
        const changeSet = rememberWikiChangeSet(out);
        if (!changeSet) throw new Error('검토 가능한 Wiki 변경 세트를 만들지 못했습니다.');
        await hydrateWikiChangeSetCurrentDocs(changeSet);
        resetToRawSourceDetail(raw.path);
        state.wikiMaterializedDocs = {
          ...(state.wikiMaterializedDocs || {}),
          [raw.path]: { changeSet, documents: changeSet.items, document: changeSet.items[0] }
        };
        return out;
      }, 'Source 기반 Wiki 변경안이 준비됐습니다. 차이를 검토한 뒤 적용하세요.');
      return;
    }

    const wikiEditDocButton = event.target.closest('[data-wiki-direct-edit], [data-wiki-edit-doc]');
    if (wikiEditDocButton) {
      const docPath = wikiEditDocButton.dataset.wikiDirectEdit || wikiEditDocButton.dataset.wikiEditDoc || '';
      if (!confirmWikiSourceNavigation(docPath)) return;
      void withUiBusy(async () => {
        const detailDoc = await loadWikiDocDetail(docPath);
        if (!detailDoc) throw new Error('편집할 Wiki를 찾을 수 없습니다.');
        state.wikiSelectedPath = docPath;
        state.wikiEditorMode = 'edit';
        state.wikiEditingPath = docPath;
        clearWikiEditorBaseline();
        if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
        renderKnowledgeWorkbench();
      }).catch((err) => showIngestNotice(`Wiki 편집 열기 실패: ${err.message}`, 'danger'));
      return;
    }

    const wikiCancelEditButton = event.target.closest('[data-wiki-cancel-edit]');
    if (wikiCancelEditButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      clearWikiEditorMode();
      renderKnowledgeWorkbench();
      return;
    }

    const wikiCreateRawButton = event.target.closest('[data-wiki-create-raw]');
    if (wikiCreateRawButton) {
      void runWikiAction(async () => {
        const payload = wikiDetailFormPayload();
        const out = await window.appApi.wikiAddRawSource({
          path: payload.path,
          title: payload.title,
          summary: payload.summary,
          tags: payload.tags,
          bodyMarkdown: payload.bodyMarkdown
        });
        if (out?.status === 'split_required') {
          showIngestNotice('원본이 너무 큽니다. 본문을 나눠서 추가하세요.', 'warning');
        } else if (out?.path) {
          state.wikiSelectedPath = out.path;
          clearWikiEditorMode();
        }
        return out;
      }, (out) => (out?.status === 'split_required' ? '' : 'Raw Source를 추가했습니다.'));
      return;
    }

    const wikiCreateDocButton = event.target.closest('[data-wiki-create-doc]');
    if (wikiCreateDocButton) {
      void runWikiAction(async () => {
        const payload = wikiDetailFormPayload();
        if (!payload.path || payload.path === 'wiki/' || !payload.title || !payload.bodyMarkdown.trim()) {
          throw new Error('Wiki path, 제목, 본문을 입력하세요.');
        }
        const out = await window.appApi.wikiCreateDoc({
          layer: 'wiki',
          path: payload.path,
          title: payload.title,
          type: payload.type || wikiTypeFromPath(payload.path),
          category: payload.category || payload.type || wikiTypeFromPath(payload.path),
          sortOrder: payload.sortOrder,
          summary: payload.summary,
          tags: payload.tags,
          bodyMarkdown: payload.bodyMarkdown,
          status: 'active',
          managementMode: payload.managementMode || 'human_curated',
          management_mode: payload.managementMode || 'human_curated',
          editOrigin: 'human_create',
          changeSummary: 'create wiki from editor',
          claims: [],
          evidence: []
        });
        if (out?.status === 'split_required') {
          throw new Error('Wiki 본문이 너무 큽니다. 내용을 나누거나 Source로 추가한 뒤 LLM 정리를 사용하세요.');
        }
        state.knowledgeTab = 'wiki';
        state.wikiSelectedPath = out?.path || payload.path;
        clearWikiEditorMode();
        return out;
      }, '새 Wiki를 저장했습니다.');
      return;
    }

    const wikiSaveSourceBodyButton = event.target.closest('[data-wiki-save-source-body]');
    if (wikiSaveSourceBodyButton) {
      const rawPath = wikiSaveSourceBodyButton.dataset.wikiSaveSourceBody || '';
      void runWikiAction(async () => {
        const out = await saveWikiRawSourceEditor(rawPath, { force: true });
        if (out?.path) {
          state.wikiSelectedPath = out.path;
          clearWikiEditorMode();
        }
        return out;
      }, 'Source를 저장했습니다. 연결된 Wiki는 갱신 필요 상태로 유지됩니다.');
      return;
    }

    const wikiSaveDocButton = event.target.closest('[data-wiki-save-doc]');
    if (wikiSaveDocButton) {
      const docPath = wikiSaveDocButton.dataset.wikiSaveDoc || '';
      void runWikiAction(async () => {
        const doc = wikiDocByPath(docPath);
        const payload = wikiDetailFormPayload();
        let out = null;
        if (doc?.layer === 'raw') {
          out = await saveWikiRawSourceEditor(docPath, {
            force: true,
            title: payload.title,
            summary: payload.summary,
            tags: payload.tags,
            bodyMarkdown: payload.bodyMarkdown,
            editOrigin: 'human',
            changeSummary: 'direct source edit'
          });
        } else {
          const nextPath = payload.path || docPath;
          if (nextPath !== docPath && wikiDocByPath(nextPath)) {
            throw new Error(`이미 존재하는 Wiki path입니다: ${nextPath}`);
          }
          const updatePayload: any = {
            path: docPath,
            id: doc?.id || '',
            newPath: nextPath,
            expectedPath: docPath,
            expectedRevision: Number(doc?.revision || 1),
            baseContentHash: String(doc?.content_hash || doc?.contentHash || ''),
            title: payload.title,
            type: payload.type || wikiTypeFromPath(nextPath),
            category: payload.category || 'uncategorized',
            sortOrder: payload.sortOrder,
            summary: payload.summary,
            tags: payload.tags,
            bodyMarkdown: payload.bodyMarkdown,
            status: 'active',
            managementMode: payload.managementMode || wikiDocManagementMode(doc),
            management_mode: payload.managementMode || wikiDocManagementMode(doc),
            editOrigin: 'human_edit',
            changeSummary: 'direct wiki edit'
          };
          if (Array.isArray(doc?.claims)) updatePayload.claims = doc.claims;
          if (Array.isArray(doc?.evidence)) updatePayload.evidence = doc.evidence;
          if (Array.isArray(doc?.source_links)) updatePayload.sourceLinks = doc.source_links;
          if (docPath === 'schema.md') {
            out = await window.appApi.wikiUpdateDoc(updatePayload);
          } else {
            if (typeof window.appApi?.wikiMoveAndUpdateDoc !== 'function') throw new Error('원자적 Wiki 편집 API를 사용할 수 없습니다.');
            out = await window.appApi.wikiMoveAndUpdateDoc(updatePayload);
          }
          if (out?.status === 'split_required') {
            throw new Error('Wiki 본문이 너무 큽니다. 저장하지 않았습니다. 내용을 여러 Wiki로 나눠주세요.');
          }
        }
        if (out?.path) {
          state.wikiSelectedPath = out.path;
          clearWikiEditorMode();
        }
        return out;
      }, (out) => (out?.status === 'split_required' ? '' : 'Wiki 항목을 저장했습니다.'));
      return;
    }

    const wikiDeleteDocButton = event.target.closest('[data-wiki-delete-doc]');
    if (wikiDeleteDocButton) {
      const docPath = wikiDeleteDocButton.dataset.wikiDeleteDoc || '';
      const doc = wikiDocByPath(docPath);
      if (!docPath || !canDeleteWikiDoc(doc)) {
        showIngestNotice('이 Wiki 항목은 삭제할 수 없습니다.', 'warning');
        return;
      }
      if (!window.confirm(`${docPath} 항목을 삭제할까요?`)) return;
      void runWikiAction(async () => {
        const out = await window.appApi.wikiDeleteDoc({ path: docPath });
        if (String(state.wikiSelectedPath || '') === docPath) {
          state.wikiSelectedPath = '';
        }
        clearWikiEditorMode();
        return out;
      }, 'Wiki 항목을 삭제했습니다.');
      return;
    }

    const wikiCancelMaterializeButton = event.target.closest('[data-wiki-cancel-materialize]');
    if (wikiCancelMaterializeButton) {
      void cancelWikiMaterialize();
      return;
    }

    const wikiMaterializeButton = event.target.closest('[data-wiki-save-and-materialize], [data-wiki-materialize]');
    if (wikiMaterializeButton) {
      const docPath = wikiMaterializeButton.dataset.wikiSaveAndMaterialize || wikiMaterializeButton.dataset.wikiMaterialize || '';
      if (!docPath || state.wikiMaterializingPath) return;
      void materializeWikiRawSource(docPath);
      return;
    }

    const wikiSaveMaterializedDocButton = event.target.closest('[data-wiki-save-materialized-doc]');
    if (wikiSaveMaterializedDocButton) {
      const rawPath = wikiSaveMaterializedDocButton.dataset.wikiSaveMaterializedDoc || '';
      const materialized = activeMaterializedDocForRaw(rawPath);
      const doc = collectMaterializedDoc(rawPath);
      if (!doc || !doc.targetPath || !doc.bodyMarkdown) {
        showIngestNotice('저장할 정리본이 없습니다.', 'warning');
        return;
      }
      void runWikiAction(async () => {
        const existing = wikiDocByPath(doc.targetPath);
        const payload = {
          path: doc.targetPath,
          title: doc.title,
          type: doc.type || wikiTypeFromPath(doc.targetPath),
          category: doc.category || doc.type || wikiTypeFromPath(doc.targetPath),
          summary: doc.summary,
          tags: doc.tags,
          bodyMarkdown: doc.bodyMarkdown,
          status: 'active',
          sourcePath: rawPath,
          sourceRevision: materialized?.document?.sourceRevision || 1,
          sourceHash: materialized?.document?.sourceHash || '',
          managementMode: materialized?.document?.managementMode || materialized?.document?.management_mode || 'llm_managed',
          editOrigin: 'llm_materialize',
          changeSummary: 'apply legacy materialized draft',
          claims: Array.isArray(materialized?.document?.claims) ? materialized.document.claims : [],
          evidence: Array.isArray(materialized?.document?.evidence) ? materialized.document.evidence : []
        };
        let saved = null;
        if (existing?.layer === 'wiki') {
          const expectedHash = String(materialized?.document?.baseContentHash || '');
          if (expectedHash && String(existing.content_hash || '') !== expectedHash) {
            throw new Error(`materialized_doc_conflict:${doc.targetPath}`);
          }
          saved = await window.appApi.wikiUpdateDoc(payload);
        } else {
          saved = await window.appApi.wikiCreateDoc({ ...payload, layer: 'wiki' });
        }
        delete state.wikiMaterializedDocs?.[rawPath];
        state.knowledgeTab = 'wiki';
        state.wikiSelectedPath = saved?.path || doc.targetPath;
        clearWikiEditorMode();
        return saved;
      }, '정리된 내용을 Wiki로 저장했습니다.');
      return;
    }

    const tabButton = event.target.closest('[data-knowledge-tab]');
    if (tabButton) {
      const nextTab = tabButton.dataset.knowledgeTab || 'raw';
      if (nextTab !== state.knowledgeTab && !confirmWikiSourceNavigation('', { force: true })) return;
      state.knowledgeTab = nextTab;
      clearWikiEditorMode();
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return;
    }

    const mobileBackButton = event.target.closest('[data-knowledge-mobile-back]');
    if (mobileBackButton) {
      if (!confirmWikiSourceNavigation('', { force: true })) return;
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return;
    }

    const chipRemoveButton = event.target.closest('[data-chip-remove]');
    if (chipRemoveButton) {
      const targetId = chipRemoveButton.dataset.chipRemove || '';
      const value = chipRemoveButton.dataset.chipValue || '';
      const hidden = document.getElementById(targetId);
      if (!hidden) return;
      const next = chipFieldValuesFromId(targetId, hidden.value).filter((item) => item !== value);
      hidden.value = serializeDelimitedValues(next, chipFieldLimitForId(targetId));
      const list = chipRemoveButton.closest('.knowledge-chip-shell')?.querySelector('.knowledge-chip-list');
      if (list) {
        list.innerHTML = renderChipItemsHtml(targetId, next);
      }
      return;
    }


  });

  window.addEventListener('resize', () => {
    if (state.view !== 'knowledge') return;
    renderKnowledgeWorkbench();
  });

  document.getElementById('refreshJobs')?.addEventListener('click', refreshJobs);
  document.getElementById('jobFilter')?.addEventListener('change', (event) => {
    state.jobFilter = event.target.value || 'all';
    renderJobs();
  });
  document.getElementById('cancelJob')?.addEventListener('click', () => cancelSelectedJob(document.getElementById('cancelJobId')?.value?.trim() || ''));
  document.getElementById('jobsList')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-job-cancel]');
    if (!button) return;
    cancelSelectedJob(button.dataset.jobCancel);
  });

  document.getElementById('refreshStatus')?.addEventListener('click', refreshStatus);
  document.getElementById('refreshHistory').addEventListener('click', refreshHistory);
  document.getElementById('loadConfigBtn').addEventListener('click', async () => {
    await Promise.all([refreshConfig(), refreshStatus(), refreshTokenMeta()]);
    await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
  });
  document.getElementById('resetConfigDraftBtn').addEventListener('click', () => {
    syncConfigForm();
    showAdminNotice('저장된 설정값으로 폼을 되돌렸습니다. 아직 저장은 하지 않았습니다.', 'neutral');
  });
  document.getElementById('saveConfigBtn').addEventListener('click', saveAdminConfig);
  document.getElementById('refreshAdminModelCatalogBtn').addEventListener('click', () => {
    refreshAdminModelCatalog(buildModelCatalogRequestFromForm({ strict: true })).catch((err) => {
      state.adminModelOptionsError = err.message;
      renderAdminModelCatalog();
    });
  });
  document.getElementById('toggleUpstreamTokenVisibility').addEventListener('click', () => {
    state.adminTokenVisible = !state.adminTokenVisible;
    renderAdminUi();
  });
  document.getElementById('adminModelSelect').addEventListener('change', () => {
    renderAdminModelCatalog();
  });
  document.getElementById('view-admin').addEventListener('keydown', (event) => {
    const sectionButton = event.target.closest('[data-admin-section]');
    if (!sectionButton || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(document.querySelectorAll('[data-admin-section]'));
    const currentIndex = buttons.indexOf(sectionButton);
    if (currentIndex < 0 || !buttons.length) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    const nextButton = buttons[nextIndex];
    state.adminSection = normalizeAdminSection(nextButton.dataset.adminSection);
    renderAdminUi();
    nextButton.focus();
    if (state.adminSection === 'tools') void refreshAdminAgenticTools();
    if (state.adminSection === 'mcp') void refreshAdminAgenticMcp();
  });
  document.getElementById('view-admin').addEventListener('click', (event) => {
    const sectionButton = event.target.closest('[data-admin-section]');
    if (sectionButton) {
      state.adminSection = normalizeAdminSection(sectionButton.dataset.adminSection);
      renderAdminUi();
      if (state.adminSection === 'tools') void refreshAdminAgenticTools();
      if (state.adminSection === 'mcp') void refreshAdminAgenticMcp();
      return;
    }
    const agenticToolButton = event.target.closest('[data-admin-agentic-tool-action]');
    if (agenticToolButton) {
      const action = agenticToolButton.dataset.adminAgenticToolAction || '';
      if (action === 'refresh' || action === 'processes') void refreshAdminAgenticTools();
      return;
    }
    const mcpButton = event.target.closest('[data-admin-mcp-action]');
    if (mcpButton) {
      const action = mcpButton.dataset.adminMcpAction || '';
      const serverId = mcpButton.dataset.adminMcpServerId || '';
      if (action === 'refresh') void refreshAdminAgenticMcp();
      if (action === 'reload') void reloadAdminAgenticMcp();
      if (action === 'import-zip') void installAdminAgenticMcpZip();
      if (action === 'test') void testAdminAgenticMcpServer(serverId);
      if (action === 'details') {
        state.adminAgenticMcpSelectedServerId = serverId;
        renderAdminMcpUi();
      }
      if (action === 'toggle-server') {
        void setAdminAgenticMcpServerEnabled(serverId, mcpButton.dataset.adminMcpEnabled === 'true');
      }
      if (action === 'remove') void removeAdminAgenticMcpServer(serverId);
      if (action === 'toggle-manual') {
        state.adminAgenticMcpManualOpen = !state.adminAgenticMcpManualOpen;
        renderAdminMcpUi();
      }
      if (action === 'save-manual') void saveManualAdminAgenticMcpServer();
      if (action === 'toggle-manifest') {
        state.adminAgenticMcpManifestOpen = !state.adminAgenticMcpManifestOpen;
        renderAdminMcpUi();
      }
      if (action === 'install-manifest') void installAdminAgenticMcpManifest();
      if (action === 'save-json') void saveAdminConfig();
      return;
    }
    const processKillButton = event.target.closest('[data-admin-process-kill]');
    if (processKillButton) {
      void killAdminAgenticProcess(processKillButton.dataset.adminProcessKill || '');
      return;
    }
    const skillActionButton = event.target.closest('[data-admin-skill-action]');
    if (skillActionButton) {
      const action = skillActionButton.dataset.adminSkillAction || '';
      const skillKey = skillActionButton.dataset.adminSkillKey || state.adminSelectedSkillKey;
      if (action === 'refresh') void refreshAdminSkills();
      if (action === 'new') beginNewAdminSkill();
      if (action === 'import') void importAdminSkillFolder();
      if (action === 'install-superpowers') void installAdminSuperpowersSkillPack();
      if (action === 'view') void openAdminSkill(skillKey, 'view');
      if (action === 'edit') void openAdminSkill(skillKey, 'edit');
      if (action === 'edit-selected') {
        const editor = state.adminSkillEditor || {};
        if (editor.origin === 'user') {
          state.adminSkillEditor = { ...editor, mode: 'edit' };
          renderAdminSkills();
        }
      }
      if (action === 'cancel-edit') {
        const editor = state.adminSkillEditor || {};
        if (editor.mode === 'create') {
          state.adminSkillEditor = null;
          renderAdminSkills();
        } else if (editor.key) {
          void openAdminSkill(editor.key, 'view');
        }
      }
      if (action === 'save') void saveAdminSkillEditor();
      if (action === 'delete') void deleteAdminSkill(skillKey);
      if (action === 'pin') void toggleAdminSkillPinned(skillKey);
      if (action === 'toggle') void toggleBuiltinAdminSkill(skillKey);
      return;
    }
    const skillRow = event.target.closest('[data-admin-skill-key]');
    if (skillRow) {
      const skillKey = skillRow.dataset.adminSkillKey || '';
      if (skillKey && skillKey !== state.adminSelectedSkillKey) void openAdminSkill(skillKey, 'view');
      return;
    }
    const historyThreadButton = event.target.closest('[data-history-thread-id]');
    if (historyThreadButton) {
      const threadId = String(historyThreadButton.dataset.historyThreadId || '').trim();
      if (!threadId || threadId === state.historyReviewThreadId) return;
      state.historyReviewThreadId = threadId;
      void refreshHistory({ preferredHistoryThreadId: threadId });
      return;
    }
    const rebuildVectorButton = event.target.closest('#adminRebuildVectorIndexBtn');
    if (rebuildVectorButton) {
      void rebuildAdminVectorIndex();
      return;
    }
    const fullRebuildVectorButton = event.target.closest('#adminFullRebuildVectorIndexBtn');
    if (fullRebuildVectorButton) {
      void rebuildAdminVectorIndex(true);
      return;
    }
    const drainVectorButton = event.target.closest('#adminDrainVectorSyncBtn');
    if (drainVectorButton) {
      void startAdminVectorDrain();
      return;
    }
    const prewarmEmbeddingButton = event.target.closest('#adminPrewarmEmbeddingBtn');
    if (prewarmEmbeddingButton) {
      void prewarmAdminEmbedding();
    }
  });
  document.getElementById('view-admin').addEventListener('input', (event) => {
    if (event.target?.id === 'adminSkillQuery') {
      state.adminSkillQuery = String(event.target.value || '');
      renderAdminSkills();
      return;
    }
    if (event.target?.id === 'adminSkillContentInput' && state.adminSkillEditor) {
      state.adminSkillEditor = {
        ...state.adminSkillEditor,
        content: String(event.target.value || '')
      };
      return;
    }
    if (event.target?.id === 'adminAgenticMcpJson') {
      state.adminAgenticMcpJsonDraft = String(event.target.value || '');
      updateAdminMcpSecretWarning();
    }
    if (event.target?.id === 'adminMcpManifestJson') {
      state.adminAgenticMcpManifestDraft = String(event.target.value || '');
    }
  });
  document.getElementById('view-admin').addEventListener('change', (event) => {
    if (event.target?.id === 'adminSkillFilter') {
      state.adminSkillFilter = String(event.target.value || 'all');
      renderAdminSkills();
      return;
    }
    if (event.target?.matches?.('[data-admin-mcp-enabled-toggle]')) {
      void setAdminAgenticMcpEnabled(Boolean(event.target.checked));
    }
  });
  [
    ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
    ['adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange'],
    ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
    ['adminUpstreamMaxBytes', 'adminUpstreamMaxBytesRange']
  ].forEach(([numberId, rangeId]) => {
    const numberEl = document.getElementById(numberId);
    const rangeEl = document.getElementById(rangeId);
    if (!numberEl || !rangeEl) return;
    numberEl.addEventListener('input', () => {
      renderAdminUi();
      renderAdminOverview();
    });
    rangeEl.addEventListener('input', (event) => {
      if (numberEl) {
        numberEl.value = String(event.target.value || numberEl.value || '');
      }
      renderAdminUi();
      renderAdminOverview();
    });
  });
  [
    'adminBaseUrl',
    'adminRagEnabledDefault',
    'adminRagMcpSearchEnabled',
    'adminDocTopKDefault',
    'adminUpstreamTimeoutMs',
    'adminContextMaxCharsTotal',
    'adminContextDocsMaxChars',
    'adminUpstreamMaxBytes',
    'adminWikiSemanticSearchEnabled',
    'adminWikiIncludeNeedsRefreshInRag',
    'adminWikiEmbeddingTimeoutMs',
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight',
    'adminLogLevel',
    'adminLogRotateMaxBytes'
  ].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', renderAdminOverview);
    document.getElementById(id)?.addEventListener('change', renderAdminOverview);
  });
  ['adminLogRotateMaxBytes'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', renderAdminUi);
    document.getElementById(id)?.addEventListener('change', renderAdminUi);
  });

  document.getElementById('saveUpstreamToken').addEventListener('click', async () => {
    try {
      const profileId = currentProfileId();
      const token = document.getElementById('upstreamToken').value;
      await window.appApi.saveUpstreamToken({ profileId, token });
      document.getElementById('upstreamToken').value = '';
      await Promise.all([refreshTokenMeta(), refreshStatus()]);
      await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
      showAdminNotice('토큰을 암호화 파일로 저장했습니다. 채팅과 지식 작업 경로에 즉시 반영됩니다.', 'good');
    } catch (err) {
      showAdminNotice(`토큰 저장 실패: ${err.message}`, 'danger');
    }
  });

  document.getElementById('checkUpstreamToken').addEventListener('click', refreshTokenMeta);
}

async function loadPromptResources() {
  const appApi = getAppApi();
  if (typeof window.appApi?.getPromptResource !== 'function' || typeof appApi?.getPromptResource !== 'function') return;
  try {
    const [prompt, historyRecent, historyFull] = await Promise.all([
      appApi.getPromptResource({ id: 'workspace/answer-policy.system.md' }),
      appApi.getPromptResource({ id: 'workspace/history-compaction-summary-recent.system.md' }),
      appApi.getPromptResource({ id: 'workspace/history-compaction-summary-full.system.md' })
    ]);
    const content = String(prompt?.content || '').trim();
    if (content) {
      workspaceAnswerPolicyMessage = Object.freeze({ role: 'system', content });
    }
    workspacePromptResources.historyCompactionSummaryRecent = String(historyRecent?.content || '').trim();
    workspacePromptResources.historyCompactionSummaryFull = String(historyFull?.content || '').trim();
  } catch {
    workspaceAnswerPolicyMessage = WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE;
    workspacePromptResources.historyCompactionSummaryRecent = '';
    workspacePromptResources.historyCompactionSummaryFull = '';
  }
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
  syncConfigForm();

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
    appApi.onWikiMaterializeStream(handleWikiMaterializeStream);
  }
  if (typeof appApi.onShutdownProgress === 'function') {
    appApi.onShutdownProgress(renderShutdownProgress);
  }

  await loadPromptResources();

  try {
    state.configSnapshot = await appApi.getRuntimeConfig();
    applyInitialChatDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
    syncChatControls();
    syncConfigForm();
  } catch (err) {
    showRendererBootstrapWarning(`초기 설정을 불러오지 못했습니다: ${err.message}`, 'warning');
  }

  const settled = await Promise.allSettled([
    refreshConfig(),
    refreshStatus(),
    refreshHistory({ forceScrollToBottom: true }),
    refreshKbStats(),
    refreshJobs(),
    refreshTokenMeta(),
    refreshRuntimeModels(),
    refreshAdminModelCatalog(buildModelCatalogRequestFromForm()),
    refreshAdminSkills(),
    refreshAdminAgenticTools(),
    refreshAdminAgenticMcp(),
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
  showAdminNotice(`초기화 실패: ${err.message}`, 'danger');
  showChatNotice(`초기화 실패: ${err.message}`, 'danger');
});
