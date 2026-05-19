const VIEW_META = {
  workspace: { title: 'Workspace', desc: '대화, 세션 설정, 시스템 상태를 함께 보는 기본 작업 화면입니다.' },
  knowledge: { title: 'Knowledge', desc: 'LLM Wiki 조회, 원본, 검토를 관리합니다.' },
  admin: { title: 'Admin', desc: '런타임 연결과 기본 정책을 관리합니다.' }
};

const MENU = [
  { key: 'workspace', label: 'Workspace', detail: '대화와 세션' },
  { key: 'knowledge', label: 'Knowledge', detail: 'LLM Wiki 관리' },
  { key: 'admin', label: 'Admin', detail: '런타임 설정' }
];
const ADMIN_SECTIONS = Object.freeze([
  { key: 'runtime', label: '연결', detail: 'Upstream 모델과 토큰' },
  { key: 'retrieval', label: 'RAG', detail: '검색 기본값과 vector' },
  { key: 'history', label: 'History', detail: '질의와 응답 검토' },
  { key: 'wiki-system', label: 'Wiki System', detail: 'Schema와 log' },
  { key: 'advanced', label: '고급', detail: '세부 튜닝' }
]);

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);
const BULK_QUERY_STATUS_LABELS = Object.freeze({
  queued: '대기 중',
  running: '실행 중',
  planning: '질의 계획',
  selecting_sources: '대상 선택',
  building_outline: '구조 생성',
  retrieving: '후보 정렬',
  reading: '문서 읽는 중',
  extracting: '근거 추출',
  synthesizing: '답변 합성',
  formatting: '답변 정리',
  writing: 'Wiki 저장',
  completed: '완료',
  failed: '실패',
  canceled: '취소됨'
});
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
const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000;
const WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE = Object.freeze({ role: 'system', content: '' });
const workspacePromptResources = {
  historyCompactionSummaryFull: '',
  historyCompactionSummaryRecent: ''
};
let workspaceAnswerPolicyMessage = WORKSPACE_ANSWER_POLICY_FALLBACK_MESSAGE;

const LAST_ACTIVE_THREAD_STORAGE_KEY = 'local-rag:last-active-thread-id';
const BYTES_PER_MB = 1024 * 1024;
const CHAT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CHAT_IMAGE_MAX_COUNT = 4;
const CHAT_IMAGE_MAX_SOURCE_BYTES = 8 * BYTES_PER_MB;
const CHAT_IMAGE_MAX_OUTPUT_BYTES = 700 * 1024;
const CHAT_IMAGE_MAX_EDGE = 1536;
const CHAT_IMAGE_THUMB_MAX_EDGE = 320;
const CHAT_IMAGE_DEFAULT_PROMPT = '첨부한 이미지에 대해 답변해줘.';
const MAX_CONTEXT_BUDGET_CHARS = 1000000;
const SESSION_PRESET_LABELS = Object.freeze({
  balanced: 'Balanced',
  deep: 'Deep Wiki',
  fast: 'Fast'
});
const BULK_SCOPE_META = Object.freeze({
  selected_sources: {
    label: '선택 문서',
    detail: '체크한 문서만 읽어 빠르게 결과를 만듭니다.'
  },
  all_sources: {
    label: '전체 문서',
    detail: '문서 전체를 순차 스캔해 폭넓게 정리합니다.'
  }
});
const BULK_SOURCE_LAYER_META = Object.freeze({
  all: { label: 'Raw + Wiki', detail: '원본과 Wiki 문서를 함께 읽습니다.' },
  raw: { label: 'Raw', detail: '원본 문서만 읽습니다.' },
  wiki: { label: 'Wiki', detail: '정리된 Wiki 문서만 읽습니다.' }
});
const BULK_UNTAGGED_GROUP_KEY = '__untagged__';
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
  uiBusyCount: 0,
  chatDraft: '',
  chatAttachments: [],
  knowledgeTab: 'wiki',
  wikiDocs: [],
  wikiFolders: [],
  wikiStats: null,
  wikiSelectedPath: 'index.md',
  wikiDocSearch: '',
  wikiSearchScope: 'all',
  wikiCategoryFilter: 'all',
  wikiSourceFilter: 'all',
  wikiSortMode: 'sidebar',
  wikiTagFilter: '',
  wikiTreeCollapsedPaths: {},
  wikiRawSearch: '',
  wikiDocDetails: {},
  wikiEditorMode: 'view',
  wikiEditingPath: '',
  wikiMaterializingPath: '',
  wikiMaterializeStreamRequestId: '',
  wikiMaterializeStreamDrafts: {},
  wikiMaterializeStreamRenderQueued: false,
  wikiMaterializedDocs: {},
  wikiCreateDraft: null,
  wikiFolderDraft: null,
  wikiRawTitle: '',
  wikiRawTags: '',
  wikiRawSummary: '',
  wikiRawBody: '',
  wikiImportFolderPath: '',
  wikiImportTargetMode: 'folder_name',
  wikiImportTargetPath: '',
  wikiImportConflictPolicy: 'skip',
  wikiImportJobId: '',
  lastAppliedWikiImportJobId: '',
  lastNotifiedWikiImportJobId: '',
  analysisResults: [],
  activeAnalysisJobId: '',
  activeAnalysisResult: null,
  lastAppliedAnalysisJobId: '',
  bulkQueryText: '국가연구개발혁신법의 핵심 내용을 근거와 함께 답변 문서로 만들어줘',
  bulkQueryScanUnit: 'auto',
  bulkQueryScope: 'selected_sources',
  bulkQuerySourceLayer: 'all',
  bulkQuerySourceSearch: '',
  bulkRunQuery: '',
  bulkQuerySourceTypeFilter: 'all',
  bulkQueryTagFilter: 'all',
  bulkQuerySelectedSources: [],
  selectedBulkQueryRunId: '',
  bulkQueryDragSourceUri: '',
  bulkQueryDragOverSourceUri: '',
  bulkQueryResults: [],
  activeBulkQueryJobId: '',
  activeBulkQueryResult: null,
  activeBulkQueryTrace: [],
  lastSavedBulkQueryJobId: '',
  bulkQueryPickerOpen: false,
  knowledgeMobilePane: 'list'
};

let jobsPollTimer = null;

function createNewThreadId() {
  return `thread-${Date.now()}`;
}

function loadStoredActiveThreadId() {
  try {
    const value = window.localStorage?.getItem(LAST_ACTIVE_THREAD_STORAGE_KEY) || '';
    return String(value).trim();
  } catch {
    return '';
  }
}

function saveStoredActiveThreadId(threadId) {
  try {
    if (!window.localStorage) return;
    const value = String(threadId || '').trim();
    if (value) {
      window.localStorage.setItem(LAST_ACTIVE_THREAD_STORAGE_KEY, value);
      return;
    }
    window.localStorage.removeItem(LAST_ACTIVE_THREAD_STORAGE_KEY);
  } catch {
    // Best-effort UI preference only.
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
          <button type="button" class="secondary" data-admin-section="${escAttr(section.key)}" role="tab">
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
}

function showChatNotice(text, tone = 'neutral') {
  setNotice('chatSystemMessage', text, tone);
}

function showIngestNotice(text, tone = 'neutral') {
  setNotice('ingestResultNotice', text, tone);
}

function showBulkQueryNotice(text, tone = 'neutral') {
  setNotice('chatSystemMessage', text, tone);
}

function showAdminNotice(text, tone = 'neutral') {
  setNotice('adminNotice', text, tone);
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

function activeWorkspacePromptValue() {
  return currentWorkspaceMode() === 'bulk' ? state.bulkQueryText : state.chatDraft;
}

function setActiveWorkspacePromptValue(value) {
  const text = String(value || '');
  if (currentWorkspaceMode() === 'bulk') {
    state.bulkQueryText = text;
  } else {
    state.chatDraft = text;
  }
}

function isCompactWorkspaceViewport() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 1080px)').matches);
  } catch {
    return false;
  }
}

function workspaceChatControlsExpanded() {
  return !isCompactWorkspaceViewport() || Boolean(state.workspaceChatControlsExpanded);
}

function workspacePromptMaxHeight() {
  const viewportLimit = Math.round((Number(window.innerHeight || 0) || 0) * 0.3);
  return Math.max(150, Math.min(280, viewportLimit || 280));
}

function resizeWorkspacePrompt() {
  const promptEl = workspacePromptElement();
  if (!promptEl) return;

  promptEl.style.height = 'auto';
  const maxHeight = workspacePromptMaxHeight();
  const nextHeight = Math.max(88, Math.min(promptEl.scrollHeight || 0, maxHeight));
  promptEl.style.height = `${nextHeight}px`;
  promptEl.style.overflowY = (promptEl.scrollHeight || 0) > maxHeight ? 'auto' : 'hidden';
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

function shouldHonorAsyncWorkspaceForceScroll(requested, userScrollToken) {
  if (!requested || state.workspaceChatUserScrollToken !== userScrollToken) return false;
  const scrollEl = workspaceChatScrollElement();
  return !scrollEl || shouldKeepScrollAtBottom(scrollEl, 24);
}

function bulkOptionMeta(map, value, fallbackLabel = '-') {
  return map[String(value || '').trim()] || { label: fallbackLabel, detail: '' };
}

function bulkScopeMeta(value) {
  return bulkOptionMeta(BULK_SCOPE_META, value, String(value || 'selected_sources'));
}

function normalizeBulkQuerySourceLayer(value) {
  const layer = String(value || '').trim();
  return Object.prototype.hasOwnProperty.call(BULK_SOURCE_LAYER_META, layer) ? layer : 'all';
}

function bulkSourceLayerMeta(value) {
  return bulkOptionMeta(BULK_SOURCE_LAYER_META, normalizeBulkQuerySourceLayer(value), 'Raw + Wiki');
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
  const docTopK = syncWorkspaceRangePair('sessionDocTopK', 'sessionDocTopKRange', { min: 1, max: 50, fallback: 20 });
  const presetKey = currentSessionPresetKey();
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || '사용자 설정';
  const modeText = [
    workspaceRagModeLabel(),
    state.stream ? 'Stream On' : 'Stream Off'
  ].join(' · ');
  const summaryEl = document.getElementById('workspaceChatControlsNotice');
  if (!summaryEl) return;
  summaryEl.textContent = `${presetLabel} · ${modeText}${state.ragEnabled ? ` · Wiki ${formatNumber(docTopK || 0)}` : ''}`;
  summaryEl.className = `pill ${state.ragEnabled ? 'good' : 'warning'} workspace-runtime-summary-pill`;
}

function workspaceRagModeLabel() {
  return state.ragEnabled ? 'Wiki RAG' : 'RAG Off';
}

function workspaceRagTone() {
  return state.ragEnabled ? 'good' : 'warning';
}

function workspaceRetrievalLabel() {
  return state.ragEnabled ? `Wiki RAG · Wiki ${formatNumber(state.docTopK)}` : 'RAG Off';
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
  if (state.ragSearching) return 'Wiki 컨텍스트를 찾고 있습니다.';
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
  return state.workspaceMode === 'bulk' ? 'bulk' : 'chat';
}

function syncWorkspaceSidebarMode() {
  state.workspaceSidebarMode = currentWorkspaceMode() === 'bulk' ? 'bulk_runs' : 'threads';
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

function stagePillHtml(label, value, tone = '') {
  return `
    <article class="workspace-status-pill ${tone}">
      <span class="workspace-status-pill-label">${esc(label)}</span>
      <strong class="workspace-status-pill-value">${esc(value)}</strong>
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

function bulkQuerySuggestionCardHtml(title, copy, prompt) {
  return `
    <button type="button" class="chat-empty-action" data-bulk-prompt-suggestion="${escAttr(prompt)}">
      <span class="chat-empty-action-label">${esc(title)}</span>
      <span class="chat-empty-action-copy">${esc(copy)}</span>
    </button>
  `;
}

function emptyBulkQueryConversationHtml() {
  const selectedCount = selectedBulkQueryRows().length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const recentCount = Array.isArray(state.bulkQueryResults) ? state.bulkQueryResults.length : 0;
  const scopeLabel = currentBulkQueryScopeUsesSelection()
    ? `선택 문서 ${formatNumber(selectedCount)}개`
    : `전체 문서 ${formatNumber(allDocCount)}개`;
  const suggestions = [
    bulkQuerySuggestionCardHtml(
      '질문 답변 문서',
      '선택한 문서를 끝까지 읽고 하나의 Wiki 답변 문서로 저장합니다.',
      '국가연구개발혁신법의 핵심 내용을 근거와 함께 답변 문서로 만들어줘.'
    ),
    bulkQuerySuggestionCardHtml(
      '선택 문서 기반 답변',
      '선택한 문서들만 사용해 질의에 대한 근거 중심 답변을 만듭니다.',
      '선택한 문서들을 기준으로 주요 공통점과 차이를 설명하는 Wiki 문서를 만들어줘.'
    ),
    bulkQuerySuggestionCardHtml(
      '근거 정리',
      '질문에 답하는 주장과 근거를 모아 재검색 가능한 KB 문서로 남깁니다.',
      '이 KB에서 정책 판단에 필요한 근거를 정리해서 답변 문서로 저장해줘.'
    )
  ].join('');

  return `
    <section class="chat-empty-state">
      <div class="chat-empty-copy-block">
        <span class="chat-empty-eyebrow">KB 생성</span>
        <h3 class="chat-empty-title">질의를 실행하면 하나의 Wiki 답변 문서가 생성됩니다.</h3>
        <p class="chat-empty-copy">일반 RAG처럼 일부 조각만 붙이지 않고, 대상 문서를 순서대로 읽어 근거 있는 답변을 저장합니다.</p>
      </div>
      <div class="chat-empty-meta">
        <span class="chat-empty-chip">실행 범위 · ${esc(scopeLabel)}</span>
        <span class="chat-empty-chip">결과 · 단일 Wiki 문서</span>
        <span class="chat-empty-chip">최근 실행 · ${esc(`${formatNumber(recentCount)}건`)}</span>
      </div>
      <div class="chat-empty-actions">
        ${suggestions}
      </div>
    </section>
  `;
}

function bindEmptyBulkQueryActions(container) {
  container.querySelectorAll('[data-bulk-prompt-suggestion]').forEach((button) => {
    button.addEventListener('click', () => {
      const promptEl = workspacePromptElement();
      if (!promptEl || activeBulkQueryJob()) return;
      const value = button.dataset.bulkPromptSuggestion || '';
      state.bulkQueryText = value;
      promptEl.value = value;
      resizeWorkspacePrompt();
      promptEl.focus();
      promptEl.setSelectionRange(value.length, value.length);
    });
  });
}

function resolveMessageTimestamp(value, fallback = Date.now()) {
  const direct = Number(value);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const parsed = Date.parse(String(value || ''));
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return fallback;
}

function buildBulkQueryConversationMessages() {
  const activeJob = activeBulkQueryJob();
  const result = state.activeBulkQueryResult && typeof state.activeBulkQueryResult === 'object' ? state.activeBulkQueryResult : null;
  const selectedRunId = currentBulkRunId();
  const activeJobId = String(activeJob?.job_id || '').trim();

  if (
    activeJob &&
    !TERMINAL_JOB_STATUSES.has(String(activeJob.status || '')) &&
    (!selectedRunId || selectedRunId === activeJobId)
  ) {
    const query = String(activeJob?.payload?.query || state.bulkQueryText || '').trim() || 'KB 생성';
    const phaseLabel = bulkQueryStatusLabel(activeJob.status, activeJob.phase);
    const progressText = formatJobProgress(activeJob.progress);
    const statsText = summarizeJobStats(activeJob.stats);
    const currentLabel = String(activeJob?.meta?.current_label || '').trim();
    const currentSource = String(activeJob?.meta?.current_source_uri || '').trim();
    const lines = [
      `현재 **${phaseLabel}** 단계입니다.`,
      progressText ? `- 진행: ${progressText}` : '',
      statsText ? `- 통계: ${statsText}` : '',
      currentLabel ? `- 현재 단위: ${currentLabel}` : '',
      currentSource ? `- 문서: ${currentSource}` : '',
      '- 선택한 문서를 순서대로 읽으며 답변 근거를 누적하고 있습니다.'
    ].filter(Boolean);
    const now = Date.now();
    return [
      {
        role: 'user',
        content: query,
        created_at: resolveMessageTimestamp(activeJob.created_at, now - 1000)
      },
      {
        role: 'assistant',
        content: lines.join('\n'),
        created_at: now,
        streaming: true
      }
    ];
  }

  if (result && (!selectedRunId || selectedRunId === String(result.job_id || '').trim())) {
    const query = String(result.query || '').trim() || String(state.bulkQueryText || '').trim() || 'KB 생성';
    const headerBits = [
      `${bulkSourceLayerMeta(result.source_layer).label}`,
      `${bulkScopeMeta(result.scope).label}`,
      `문서 ${formatNumber(result?.stats?.source_count || result?.source_uris?.length || 0)}개`,
      `단위 ${formatNumber(result?.stats?.unit_count || 0)}개`,
      `근거 ${formatNumber(result?.stats?.evidence_count || result?.stats?.accepted_rows || 0)}개`
    ];
    if (result.saved_result_uri) {
      headerBits.push(`저장 ${result.saved_result_title || result.saved_result_uri}`);
    }
    let assistantContent = bulkQueryResultMarkdown(result);
    if (!assistantContent) {
      const resultJson = bulkQueryResultJson(result);
      assistantContent = resultJson ? `\`\`\`json\n${resultJson}\n\`\`\`` : '구조화된 결과가 없습니다.';
    }
    if (headerBits.length) {
      assistantContent = `_${headerBits.join(' · ')}_\n\n${assistantContent}`;
    }
    const createdAt = resolveMessageTimestamp(result.created_at, Date.now() - 1000);
    const completedAt = resolveMessageTimestamp(result.completed_at, Date.now());
    return [
      {
        role: 'user',
        content: query,
        created_at: createdAt
      },
      {
        role: 'assistant',
        content: assistantContent,
        created_at: completedAt,
        citations: buildBulkQueryCitationMap(result)
      }
    ];
  }

  return [];
}

function renderBulkQueryConversation(options = {}) {
  const box = document.getElementById('chatMessages');
  const label = document.getElementById('conversationThreadLabel');
  const statusStrip = document.getElementById('conversationStatusStrip');
  const textEl = workspacePromptElement();
  const scopeEl = document.getElementById('bulkQueryScope');
  const layerEl = document.getElementById('bulkQuerySourceLayer');
  const metaEl = document.getElementById('workspaceComposerMeta');
  const sessionMetaEl = document.getElementById('workspaceBulkControlsNotice');
  const clearBtn = document.getElementById('clearChatPromptBtn');
  const runBtn = document.getElementById('sendChatBtn');
  const copyBtn = document.getElementById('workspaceCopyResultBtn');
  const saveBtn = document.getElementById('workspaceSaveResultBtn');
  const cancelBtn = document.getElementById('workspaceCancelBtn');
  if (!box) return;

  const messages = buildBulkQueryConversationMessages();
  const bulkJob = activeBulkQueryJob();
  const bulkResult = state.activeBulkQueryResult && typeof state.activeBulkQueryResult === 'object' ? state.activeBulkQueryResult : null;
  const selectedCount = selectedBulkQueryRows().length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const resultMarkdown = bulkQueryResultMarkdown(bulkResult);
  const preferredCopyMode = 'markdown';
  const copyReady = Boolean(resultMarkdown);
  const activeResultJobId = String(bulkResult?.job_id || '').trim();
  const busy = Boolean(bulkJob);
  const composerLabel = document.getElementById('workspaceComposerLabel');
  const sourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;
  const scrollEl = workspaceChatScrollElement(box);
  const forceScrollToBottom = Boolean(options.forceScrollToBottom) &&
    (Boolean(options.forceScrollFromAnyPosition) || shouldKeepScrollAtBottom(scrollEl, 24));
  const shouldStickToBottom = Boolean(bulkJob);
  const previousScrollTop = workspaceChatScrollTopBeforeRender(scrollEl);

  if (label) {
    if (bulkJob) {
      label.textContent = `${bulkQueryStatusLabel(bulkJob.status, bulkJob.phase)} · ${summarizeBulkQueryTarget(bulkJob)}`;
    } else if (bulkResult) {
      label.textContent = `${safeDateLabel(bulkResult.completed_at)} · 근거 ${formatNumber(bulkResult?.stats?.evidence_count || bulkResult?.stats?.accepted_rows || 0)}개 · ${String(bulkResult.query || '').trim() || 'KB 생성'}`;
    } else {
      label.textContent = currentBulkQueryScopeUsesSelection()
        ? `${sourceLayerLabel} 선택 문서 ${formatNumber(selectedCount)}개를 기준으로 질의를 실행합니다.`
        : `${sourceLayerLabel} 전체 문서 ${formatNumber(allDocCount)}개를 순차 스캔합니다.`;
    }
  }

  if (statusStrip) {
    statusStrip.innerHTML = [
      stagePillHtml('대상', sourceLayerLabel, 'good'),
      stagePillHtml('범위', currentBulkQueryScopeUsesSelection() ? `${formatNumber(selectedCount)}개 문서` : `${formatNumber(allDocCount)}개 문서`, currentBulkQueryScopeUsesSelection() && !selectedCount ? 'warning' : 'good'),
      stagePillHtml('결과', '단일 Wiki 문서', ''),
      stagePillHtml(
        '상태',
        bulkJob ? bulkQueryStatusLabel(bulkJob.status, bulkJob.phase) : bulkResult ? '완료' : '대기 중',
        bulkJob ? 'warning' : bulkResult ? 'good' : 'muted'
      )
    ].join('');
  }

  if (textEl) {
    if (textEl.value !== state.bulkQueryText) textEl.value = state.bulkQueryText;
    textEl.disabled = busy;
    textEl.readOnly = busy;
    textEl.placeholder = busy
      ? 'KB 생성 작업이 실행 중입니다. 취소 버튼으로 현재 실행을 중단할 수 있습니다.'
      : '예: 국가연구개발혁신법의 핵심 내용을 근거와 함께 답변 문서로 만들어줘';
  }
  if (scopeEl) {
    scopeEl.value = String(state.bulkQueryScope || 'selected_sources');
    scopeEl.disabled = busy;
  }
  if (layerEl) {
    layerEl.value = normalizeBulkQuerySourceLayer(state.bulkQuerySourceLayer);
    layerEl.disabled = busy;
  }
  if (metaEl) {
    metaEl.textContent = bulkJob
      ? `${formatJobProgress(bulkJob.progress) || summarizeJobStats(bulkJob.stats) || '문서를 읽고 근거를 모으는 중입니다.'}`
      : bulkResult
        ? `근거 ${formatNumber(bulkResult?.stats?.evidence_count || bulkResult?.stats?.accepted_rows || 0)}개 · 단위 ${formatNumber(bulkResult?.stats?.unit_count || 0)}개 · ${safeDateLabel(bulkResult.completed_at)}`
        : 'Enter 실행, Shift+Enter 줄바꿈';
  }
  if (sessionMetaEl) {
    sessionMetaEl.textContent = currentBulkQueryScopeUsesSelection()
      ? `${sourceLayerLabel} · 선택 문서 ${formatNumber(selectedCount)}개 · 최근 실행 ${formatNumber((state.bulkQueryResults || []).length)}건`
      : `${sourceLayerLabel} · 전체 문서 ${formatNumber(allDocCount)}개 · 최근 실행 ${formatNumber((state.bulkQueryResults || []).length)}건`;
  }
  if (clearBtn) clearBtn.disabled = busy;
  if (runBtn) runBtn.disabled = busy;
  if (copyBtn) {
    copyBtn.disabled = !copyReady;
    copyBtn.dataset.bulkCopyResult = preferredCopyMode;
    copyBtn.textContent = '문서 복사';
    copyBtn.classList.toggle('hidden', false);
  }
  if (saveBtn) {
    saveBtn.disabled = !(activeResultJobId && !bulkResult?.saved_result_uri);
    saveBtn.dataset.bulkSaveResult = activeResultJobId;
    saveBtn.textContent = bulkResult?.saved_result_uri ? '저장됨' : '문서로 저장';
    saveBtn.classList.toggle('hidden', false);
  }
  if (cancelBtn) {
    cancelBtn.disabled = !bulkJob;
    cancelBtn.dataset.bulkCancelJob = String(bulkJob?.job_id || '');
    cancelBtn.classList.toggle('hidden', false);
  }
  if (runBtn) {
    runBtn.textContent = '생성';
    runBtn.classList.remove('danger');
  }
  if (composerLabel) composerLabel.textContent = '질의';
  resizeWorkspacePrompt();

  if (!messages.length) {
    box.innerHTML = emptyBulkQueryConversationHtml();
    bindEmptyBulkQueryActions(box);
    return;
  }

  if (window.ChatMarkdownViewer?.renderConversation) {
    window.ChatMarkdownViewer.renderConversation(box, {
      messages,
      emptyText: 'KB 생성 결과가 아직 없습니다.'
    });
  } else {
    box.innerHTML = messages
      .map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const roleName = role === 'user' ? '나' : 'KB 생성';
        const streaming = msg.streaming ? '<span class="message-streaming">실행 중</span>' : '';
        return `
          <article class="message ${role}">
            <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(msg.created_at))}</span>${streaming}</span>
            <div class="message-body">${esc(msg.content || '')}</div>
          </article>
        `;
      })
      .join('');
  }

  restoreWorkspaceChatScrollAfterRender(workspaceChatScrollElement(box), {
    forceScrollToBottom,
    shouldStickToBottom,
    previousScrollTop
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
  const strategy = String(trace.compaction_strategy || '');
  const targetChars = Number(trace.compaction_target_chars || 0);
  const omittedHits = Array.isArray(trace.omitted_hits) ? trace.omitted_hits : [];
  const timings = trace.timings && typeof trace.timings === 'object' ? trace.timings : {};
  const totalMs = Number(timings.provider_worker_total_ms || timings.total_ms || 0);
  const searchMs = Number(timings.search_ms || timings.search_total_ms || 0);
  const ftsMs = Number(timings.search_fts_ms || 0);
  const semanticMs = Number(timings.search_semantic_ms || 0);
  const packMs = Number(timings.context_pack_ms || 0);
  const compactMs = Number(timings.compaction_ms || 0);
  const summary = [
    requested ? `Wiki 검색 ${formatNumber(requested)} 요청` : 'Wiki 검색',
    `검색 ${formatNumber(retrieved)}`,
    `포함 ${formatNumber(included)}`,
    totalMs ? `전체 ${formatNumber(totalMs)}ms` : '',
    searchMs ? `검색 ${formatNumber(searchMs)}ms` : '',
    ftsMs ? `FTS ${formatNumber(ftsMs)}ms` : '',
    semanticMs ? `Vector ${formatNumber(semanticMs)}ms` : '',
    packMs ? `Pack ${formatNumber(packMs)}ms` : '',
    compactMs ? `Compact ${formatNumber(compactMs)}ms` : '',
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

function applyRagTraceToDebug(ragTrace) {
  if (!ragTrace || typeof ragTrace !== 'object') return;
  if (!state.ragSearchDebug || typeof state.ragSearchDebug !== 'object') return;
  state.ragSearchDebug = {
    ...state.ragSearchDebug,
    ragTrace
  };
  renderStatusSummary();
}

function renderStatusSummary() {
  const bulkMode = currentWorkspaceMode() === 'bulk';
  const bulkJob = activeBulkQueryJob();
  const bulkResult = state.activeBulkQueryResult && typeof state.activeBulkQueryResult === 'object' ? state.activeBulkQueryResult : null;
  const bulkRunId = currentBulkRunId();
  const bulkStatus = bulkJob
    ? bulkQueryStatusLabel(bulkJob.status, bulkJob.phase)
    : bulkResult
      ? '완료'
      : '대기 중';
  const bulkTone = bulkJob ? 'warning' : bulkResult ? 'good' : 'neutral';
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
  const upstreamBaseUrl = String(upstream.appliedBaseUrl || '').trim();
  const upstreamReady = Boolean(upstreamBaseUrl);
  const tokenReady = Boolean(upstream.appliedTokenConfigured || upstream.storedTokenExists);
  const providerHost = state.status ? `${state.status.providerHost}:${state.status.providerPort}` : '연결 준비 중';
  const wikiPageCount = wikiStatCount('byLayer', 'wiki');
  const rawSourceCount = wikiStatCount('byLayer', 'raw');
  const activeJobs = activeJobCount();
  const chatStatus = currentChatStatusLabel();
  const chatTone = chatStatusTone();
  const bulkSourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;
  const statusPills = bulkMode
    ? [
        workspaceStatusPillHtml('현재 상태', bulkStatus, bulkTone),
        workspaceStatusPillHtml('대상', bulkSourceLayerLabel, 'good'),
        workspaceStatusPillHtml('범위', currentBulkQueryScopeUsesSelection() ? '선택 문서' : '전체 문서', currentBulkQueryScopeUsesSelection() ? 'good' : 'muted'),
        workspaceStatusPillHtml('결과', '단일 Wiki 문서', ''),
        workspaceStatusPillHtml('저장', '자동 저장', '')
      ].join('')
    : [
        workspaceStatusPillHtml('현재 상태', chatStatus, chatTone),
        workspaceStatusPillHtml('모델', modelLabel, ''),
        workspaceStatusPillHtml('프리셋', presetLabel, ''),
        workspaceStatusPillHtml('모드', workspaceRagModeLabel(), workspaceRagTone()),
        workspaceStatusPillHtml('스트림', state.stream ? '켜짐' : '꺼짐', state.stream ? 'good' : 'muted')
      ].join('');
  const signalCards = bulkMode
    ? [
        workspaceSignalCardHtml('연결 상태', upstreamReady ? '연결됨' : '설정 필요', providerHost, upstreamReady ? 'good' : 'warning'),
        workspaceSignalCardHtml('Wiki 자원', formatNumber(wikiPageCount), `원본 ${formatNumber(rawSourceCount)}개`, ''),
        workspaceSignalCardHtml('실행', bulkRunId || '-', bulkResult ? `근거 ${formatNumber(bulkResult?.stats?.evidence_count || bulkResult?.stats?.accepted_rows || 0)}개` : bulkJob ? formatJobProgress(bulkJob.progress) || '실행 중' : '선택 없음', bulkResult ? 'good' : bulkJob ? 'warning' : ''),
        workspaceSignalCardHtml('백그라운드 작업', formatNumber(activeJobs), activeJobs ? '백그라운드 작업 진행 중' : '활성 작업 없음', activeJobs ? 'warning' : 'good')
      ].join('')
    : [
        workspaceSignalCardHtml('연결 상태', upstreamReady ? '연결됨' : '설정 필요', providerHost, upstreamReady ? 'good' : 'warning'),
        workspaceSignalCardHtml('Wiki 자원', formatNumber(wikiPageCount), `원본 ${formatNumber(rawSourceCount)}개`, ''),
        workspaceSignalCardHtml('현재 대화', currentThreadTitle(), `${formatNumber(messageCount)}개 메시지`, ''),
        workspaceSignalCardHtml('백그라운드 작업', formatNumber(activeJobs), activeJobs ? '백그라운드 작업 진행 중' : '활성 작업 없음', activeJobs ? 'warning' : 'good')
      ].join('');

  if (!bulkMode) {
    const conversationThreadLabel = document.getElementById('conversationThreadLabel');
    if (conversationThreadLabel) {
      conversationThreadLabel.textContent = `${currentThreadTitle()} · ${formatNumber(messageCount)}개 메시지`;
    }

    const conversationStatusStrip = document.getElementById('conversationStatusStrip');
    if (conversationStatusStrip) {
      conversationStatusStrip.innerHTML = [
        workspaceStatusPillHtml('상태', chatStatus, chatTone),
        workspaceStatusPillHtml('모델', modelLabel, ''),
        workspaceStatusPillHtml('검색 범위', workspaceRetrievalLabel(), workspaceRagTone())
      ].join('');
    }
  }

  const workspaceStatus = document.getElementById('workspaceStatusSummary');
  if (workspaceStatus) {
    workspaceStatus.innerHTML = `
      <div class="workspace-status-current ${bulkMode ? bulkTone : chatTone}">
        <div class="workspace-status-copy">
          <span class="workspace-status-kicker">현재 상태</span>
          <strong class="workspace-status-title">${esc(bulkMode ? bulkStatus : chatStatus)}</strong>
          <p class="workspace-status-detail">${esc(
            bulkMode
              ? (bulkJob
                  ? (formatJobProgress(bulkJob.progress) || '선택한 문서를 읽고 근거를 모으는 중입니다.')
                  : bulkResult
                    ? `근거 ${formatNumber(bulkResult?.stats?.evidence_count || bulkResult?.stats?.accepted_rows || 0)}개 · ${safeDateLabel(bulkResult.completed_at)}`
                    : '문서를 선택하고 질의를 입력하면 같은 작업면에서 KB 답변 문서를 생성합니다.')
              : chatStatusDetail()
          )}</p>
        </div>
        <span class="pill ${bulkMode ? bulkTone : chatTone}">${esc(upstreamReady ? '연결 준비 완료' : '연결 설정 필요')}</span>
      </div>
      <div class="workspace-status-pill-row">
        ${statusPills}
      </div>
      <div class="workspace-signal-grid">
        ${signalCards}
      </div>
      ${bulkMode ? '' : renderRagSearchDebugDetails()}
      <details class="details-block workspace-status-details">
        <summary>런타임 상태 원문</summary>
        <pre class="compact-pre workspace-raw-pre">${esc(text)}</pre>
      </details>
    `;
  }

  const workspaceStatusPill = document.getElementById('workspaceStatusCollapsedPill');
  if (workspaceStatusPill) {
    const label = bulkMode ? bulkStatus : chatStatus;
    const tone = bulkMode ? bulkTone : chatTone;
    workspaceStatusPill.textContent = label;
    workspaceStatusPill.className = `pill ${tone === 'neutral' ? 'subtle' : tone}`;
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

  if (currentWorkspaceMode() === 'bulk') {
    return;
  }

  if (promptEl) {
    if (promptEl.value !== state.chatDraft) promptEl.value = state.chatDraft;
    promptEl.disabled = state.sending;
    promptEl.readOnly = state.sending;
    promptEl.placeholder = state.sending
      ? '응답 생성 중입니다. 중지 버튼으로 현재 요청을 멈출 수 있습니다.'
      : '메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈';
  }

  if (clearBtn) {
    clearBtn.disabled = state.sending;
  }

  if (sendBtn) {
    sendBtn.textContent = state.cancelingChat ? '중지 중...' : state.sending ? '중지' : '보내기';
    sendBtn.classList.toggle('danger', state.sending);
    sendBtn.disabled = state.cancelingChat;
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
    metaEl.textContent = '';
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

function totalKbChunks(rows) {
  return (Array.isArray(rows) ? rows : []).reduce((sum, row) => sum + Number(row?.chunks || 0), 0);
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

function currentThreadPayloadMessages() {
  return [
    ...(Array.isArray(state.messages) ? state.messages : []),
    ...visiblePendingMessages()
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

function buildChatAttempts(currentText, attachments = []) {
  const text = String(currentText || '').trim();
  const currentUser = { role: 'user', content: buildUserMessageContent(text, attachments) };
  const history = currentThreadPayloadMessages();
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
  if (status === 413) return true;
  const code = String(output?.body?.error?.code || '').trim().toLowerCase();
  const message = String(output?.body?.error?.message || '').trim().toLowerCase();
  return (
    code === 'request_too_large' ||
    code.includes('too_large') ||
    message.includes('request entity too large') ||
    message.includes('payload too large') ||
    (message.includes('payload') && message.includes('large'))
  );
}

function nextPaintFrame() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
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

function summarizeTags(tags) {
  return normalizeTags(tags).join(', ');
}

function normalizeTags(tags) {
  return Array.isArray(tags)
    ? tags.map((tag) => String(tag || '').trim()).filter(Boolean)
    : [];
}

function isKnowledgeStackMode() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 980px)').matches);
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

function renderChipInputField(options = {}) {
  const id = String(options.id || '').trim();
  const label = String(options.label || '').trim();
  const placeholder = String(options.placeholder || '').trim();
  const editorPlaceholder = String(options.editorPlaceholder || '입력 후 Enter').trim();
  const kind = String(options.kind || chipFieldKindForId(id)).trim() || 'tag';
  const className = String(options.className || '').trim();
  const values = chipFieldValuesFromId(id, options.value);
  const disabledAttr = options.disabled ? 'disabled' : '';
  return `
    <label class="field knowledge-chip-field ${className}">
      <span>${esc(label)}</span>
      <input id="${escAttr(id)}" type="hidden" value="${escAttr(serializeDelimitedValues(values, chipFieldLimitForId(id)))}" />
      <div class="knowledge-chip-shell" data-chip-field="${escAttr(id)}" data-chip-kind="${escAttr(kind)}">
        <div class="knowledge-chip-list">${renderChipItemsHtml(id, values, { kind, emptyText: placeholder })}</div>
        <input
          type="text"
          class="knowledge-chip-editor"
          data-chip-editor-for="${escAttr(id)}"
          placeholder="${escAttr(editorPlaceholder)}"
          autocomplete="off"
          ${disabledAttr}
        />
      </div>
    </label>
  `;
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
  return {
    id: String(attachment?.id || '').trim(),
    name: String(attachment?.name || '').trim(),
    mime: String(attachment?.mime || '').trim(),
    size: Number(attachment?.size || 0),
    width: Number(attachment?.width || 0),
    height: Number(attachment?.height || 0),
    path: String(attachment?.path || '').trim(),
    thumbnailDataUrl: String(attachment?.thumbnailDataUrl || '').trim()
  };
}

function chatAttachmentMetadataList(attachments = []) {
  return (Array.isArray(attachments) ? attachments : [])
    .map(chatAttachmentMetadata)
    .filter((row) => row.id || row.path || row.thumbnailDataUrl);
}

function buildUserMessageContent(text, attachments = []) {
  const rows = Array.isArray(attachments) ? attachments : [];
  if (!rows.length) return text;
  const parts = [];
  if (String(text || '').trim()) {
    parts.push({ type: 'text', text: String(text || '') });
  }
  rows.forEach((attachment) => {
    const dataUrl = String(attachment?.dataUrl || '').trim();
    if (dataUrl) {
      parts.push({ type: 'image_url', image_url: { url: dataUrl } });
    }
  });
  return parts.length ? parts : String(text || '');
}

async function addChatImageFiles(fileList) {
  if (state.sending) return;
  if (typeof window.appApi?.saveChatAttachment !== 'function') {
    showChatNotice('이미지 첨부 저장 기능을 사용할 수 없습니다.', 'danger');
    return;
  }
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  const current = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
  const room = Math.max(0, CHAT_IMAGE_MAX_COUNT - current.length);
  if (!room) {
    showChatNotice(`이미지는 최대 ${CHAT_IMAGE_MAX_COUNT}개까지 첨부할 수 있습니다.`, 'warning');
    return;
  }
  let added = 0;
  for (const file of files.slice(0, room)) {
    try {
      const prepared = await prepareChatImageAttachment(file);
      const saved = await window.appApi.saveChatAttachment(prepared);
      state.chatAttachments.push({
        ...chatAttachmentMetadata(saved),
        dataUrl: prepared.dataUrl,
        thumbnailDataUrl: saved?.thumbnailDataUrl || prepared.thumbnailDataUrl,
        clientId: `${Date.now()}-${Math.random().toString(16).slice(2)}`
      });
      added += 1;
      renderChatAttachmentPreview();
      syncChatComposerState();
      await nextPaintFrame();
    } catch (err) {
      showChatNotice(err.message || '이미지 첨부에 실패했습니다.', 'danger');
    }
  }
  if (files.length > room) {
    showChatNotice(`최대 ${CHAT_IMAGE_MAX_COUNT}개까지만 첨부했습니다.`, 'warning');
  } else if (added) {
    showChatNotice(`이미지 ${added}개를 첨부했습니다.`, 'neutral');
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
  const bulkMode = currentWorkspaceMode() === 'bulk';
  const attachments = Array.isArray(state.chatAttachments) ? state.chatAttachments : [];
  if (attachBtn) {
    attachBtn.disabled = state.sending || bulkMode || attachments.length >= CHAT_IMAGE_MAX_COUNT;
    attachBtn.classList.toggle('hidden', bulkMode);
  }
  if (!host) return;
  host.classList.toggle('hidden', bulkMode || !attachments.length);
  if (bulkMode || !attachments.length) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = attachments.map((attachment, index) => {
    const label = attachment.name || `Image ${index + 1}`;
    const src = attachment.thumbnailDataUrl || attachment.dataUrl || '';
    const removeId = attachment.clientId || attachment.id || '';
    const size = attachment.width && attachment.height ? `${attachment.width}x${attachment.height}` : '';
    return `
      <figure class="chat-attachment-chip">
        <img src="${escAttr(src)}" alt="${escAttr(label)}" />
        <figcaption>
          <span class="chat-attachment-name" title="${escAttr(label)}">${esc(label)}</span>
          <span class="chat-attachment-size">${esc(size || attachment.mime || 'image')}</span>
        </figcaption>
        <button type="button" class="chat-attachment-remove" data-chat-attachment-remove="${escAttr(removeId)}" aria-label="Remove image">×</button>
      </figure>
    `;
  }).join('');
}

function normalizeRagCitationId(value) {
  const match = String(value || '').trim().match(/^D(\d+)$/i);
  return match ? `D${Number(match[1])}` : '';
}

function wikiPathFromCitation(citation) {
  const sourceUri = String(citation?.source_uri || '').trim();
  if (sourceUri.startsWith('wiki:')) return sourceUri.slice(5);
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
      metadata?.thinking_content ||
      message?.reasoning_content ||
      message?.thinking_content ||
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

function agenticEventLabel(event) {
  const type = String(event?.type || '');
  const tool = String(event?.tool || '').trim();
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
  const rows = [...new Set(messageAgenticEvents(message).map(agenticEventLabel).filter(Boolean))].slice(0, 6);
  return rows.length ? `> Agentic: ${rows.join(' · ')}\n\n` : '';
}

function citationAuditPrelude(message) {
  const audit = messageCitationAudit(message);
  if (!audit?.enabled || audit.ok) return '';
  const parts = [];
  const missing = Number(audit.missingCitationCount || audit.uncitedFactualSentences?.length || 0);
  if (missing > 0) parts.push(`미인용 문장 ${missing}`);
  const unsupported = Array.isArray(audit.unsupportedCitationIds) ? audit.unsupportedCitationIds.filter(Boolean) : [];
  if (unsupported.length) parts.push(`미지원 ID ${unsupported.slice(0, 4).join(', ')}`);
  const used = Array.isArray(audit.usedCitationIds) ? audit.usedCitationIds.length : 0;
  const available = Array.isArray(audit.availableCitationIds) ? audit.availableCitationIds.length : 0;
  if (used || available) parts.push(`사용 ${used}/${available}`);
  return parts.length ? `> Citation audit: ${parts.join(' · ')}\n\n` : '';
}

function buildRagCitationMap(trace) {
  const rows = Array.isArray(trace?.included_hits) ? trace.included_hits : [];
  const out = {};
  for (const row of rows) {
    const citationId = normalizeRagCitationId(row?.citation_id);
    if (!citationId) continue;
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
      wiki_path: wikiPathFromCitation(row)
    };
  }
  return out;
}

function wikiPathFromSourceUri(sourceUri) {
  const value = String(sourceUri || '').trim().split('#')[0];
  if (value.startsWith('wiki:')) return value.slice(5);
  return value.endsWith('.md') ? value : '';
}

function buildBulkQueryCitationMap(result) {
  const formattedRows = Array.isArray(result?.formatted?.evidence_rows) ? result.formatted.evidence_rows : [];
  const rawRows = formattedRows.length
    ? formattedRows
    : Array.isArray(result?.evidence_rows)
      ? result.evidence_rows.map((entry, index) => ({ ...(entry?.row || {}), ...entry, id: `D${index + 1}` }))
      : [];
  const out = {};
  rawRows.forEach((row, index) => {
    const citationId = normalizeRagCitationId(row?.citation_id || row?.id || `D${index + 1}`);
    if (!citationId) return;
    const sourceUri = String(row?.source_uri || row?.citation || '').trim();
    const wikiPath = String(row?.wiki_path || wikiPathFromSourceUri(sourceUri)).trim();
    if (!wikiPath) return;
    out[citationId] = {
      citation_id: citationId,
      source_uri: sourceUri,
      title: String(row?.source_title || row?.title || wikiPath).trim(),
      section_path: String(row?.section_path || '').trim(),
      matched_child_id: String(row?.unit_id || '').trim(),
      start_line: Number(row?.start_line || 0),
      end_line: Number(row?.end_line || row?.start_line || 0),
      pack: 'kb-generation',
      score: Number(row?.confidence || row?.relevance || 0),
      wiki_path: wikiPath
    };
  });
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

function docSourceTypeLabel(type) {
  if (type === 'paste') return '직접 입력';
  if (type === 'file') return '파일';
  if (type === 'url') return 'URL';
  if (type === 'raw_source') return 'Raw';
  if (type === 'wiki_page') return 'Wiki';
  return type || '문서';
}

function knowledgeFileCountLabel(count) {
  return `${formatNumber(count || 0)}개 파일`;
}

function knowledgeChunkCountLabel(count) {
  return `${formatNumber(count || 0)}개 조각`;
}

function userFacingDocSourceUri(sourceUri) {
  const value = String(sourceUri || '').trim();
  if (!value) return '';
  if (value.startsWith('paste://')) return '';
  if (value.startsWith('file://')) return value.slice('file://'.length);
  return value;
}

function bulkQuerySourceSubLabel(row) {
  const type = String(row?.source_type || '').trim();
  if (type === 'paste') return '';
  return userFacingDocSourceUri(row?.source_uri);
}

function bulkQuerySourceMetaLabel(row, options = {}) {
  const parts = [];
  const type = String(row?.source_type || '').trim();
  const tags = normalizeTags(row?.tags);
  const compact = Boolean(options.compact);
  if (type === 'paste') {
    parts.push('직접 입력 문서');
  }
  if (options.includeTags && tags.length) {
    parts.push(tags.slice(0, 2).map((tag) => `#${tag}`).join(' '));
  }
  if (!compact) {
    parts.push(`${formatNumber(row?.child_chunks || 0)} chunks`);
  }
  const updatedAt = safeDateLabel(row?.updated_at);
  if (updatedAt) parts.push(updatedAt);
  return parts.filter(Boolean).join(' · ');
}

function filteredBulkQueryDocSources() {
  const query = state.bulkQuerySourceSearch.trim().toLowerCase();
  const typeFilter = String(state.bulkQuerySourceTypeFilter || 'all').trim();
  const tagFilter = String(state.bulkQueryTagFilter || 'all').trim();
  const rows = Array.isArray(state.docSources) ? state.docSources : [];
  return rows.filter((row) => {
    if (typeFilter !== 'all' && String(row?.source_type || '').trim() !== typeFilter) {
      return false;
    }
    const tags = Array.isArray(row?.tags) ? row.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
    if (tagFilter !== 'all' && !tags.includes(tagFilter)) {
      return false;
    }
    if (!query) return true;
    const haystack = [
      row.title,
      row.source_uri,
      row.preview_text,
      ...tags
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

function bulkQuerySourcePath(row) {
  const raw = String(row?.wiki_path || row?.source_uri || '').trim();
  const withoutScheme = raw.startsWith('wiki:') ? raw.slice(5) : raw.replace(/^file:\/\//, '');
  return withoutScheme.replace(/\\/g, '/').replace(/[?#].*$/, '');
}

function bulkQuerySourceFolder(row) {
  const pathValue = bulkQuerySourcePath(row);
  const parts = pathValue.split('/').map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) {
    const layer = String(row?.layer || '').trim();
    if (layer === 'raw') return 'raw';
    if (layer === 'wiki') return 'wiki';
    return 'root';
  }
  parts.pop();
  return parts.join('/') || 'root';
}

function bulkQueryGroupLabel(kind, key) {
  const groupKey = String(key || '').trim();
  if (kind === 'tag') return groupKey === BULK_UNTAGGED_GROUP_KEY ? '태그 없음' : `#${groupKey}`;
  return groupKey || 'root';
}

function bulkQueryRowsForGroup(kind, key) {
  const groupKind = String(kind || '').trim();
  const groupKey = String(key || '').trim();
  const rows = filteredBulkQueryDocSources();
  if (groupKind === 'tag') {
    return rows.filter((row) => {
      const tags = Array.isArray(row?.tags) ? row.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
      if (groupKey === BULK_UNTAGGED_GROUP_KEY) return tags.length === 0;
      return tags.includes(groupKey);
    });
  }
  return rows.filter((row) => bulkQuerySourceFolder(row) === groupKey);
}

function bulkQuerySourceGroups(kind, rows, selectedSet) {
  const groupKind = String(kind || 'folder').trim();
  const selected = selectedSet || selectedBulkQuerySourceSet();
  const groups = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const sourceUri = String(row?.source_uri || '').trim();
    if (!sourceUri) continue;
    const keys = groupKind === 'tag'
      ? (() => {
          const tags = Array.isArray(row?.tags) ? row.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
          return tags.length ? tags : [BULK_UNTAGGED_GROUP_KEY];
        })()
      : [bulkQuerySourceFolder(row)];
    for (const key of keys) {
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          label: bulkQueryGroupLabel(groupKind, key),
          count: 0,
          selectedCount: 0,
          sampleTitle: ''
        });
      }
      const group = groups.get(key);
      group.count += 1;
      if (selected.has(sourceUri)) group.selectedCount += 1;
      if (!group.sampleTitle) group.sampleTitle = String(row?.title || row?.source_uri || '').trim();
    }
  }
  return [...groups.values()].sort((a, b) =>
    Number(b.count || 0) - Number(a.count || 0) ||
    String(a.label || '').localeCompare(String(b.label || ''), 'ko')
  );
}

function renderBulkQueryGroupList(kind, rows, selectedSet, options = {}) {
  const groups = bulkQuerySourceGroups(kind, rows, selectedSet);
  const limit = Number.isFinite(Number(options.limit)) ? Math.max(1, Number(options.limit)) : 120;
  const visible = groups.slice(0, limit);
  const hiddenCount = Math.max(0, groups.length - visible.length);
  const kindLabel = kind === 'tag' ? '태그' : '폴더';
  if (!visible.length) {
    return `<p class="empty-note compact">${esc(`${kindLabel} 그룹이 없습니다.`)}</p>`;
  }
  return `
    <div class="bulk-picker-group-list" data-bulk-group-kind="${escAttr(kind)}">
      ${visible.map((group) => {
        const selectedCount = Number(group.selectedCount || 0);
        const count = Number(group.count || 0);
        const allSelected = count > 0 && selectedCount >= count;
        const someSelected = selectedCount > 0 && selectedCount < count;
        return `
          <article class="bulk-picker-group-row ${allSelected ? 'active' : someSelected ? 'partial' : ''}">
            <button type="button" class="bulk-picker-group-main" data-bulk-select-group="${escAttr(kind)}" data-bulk-group-key="${escAttr(group.key)}">
              <strong>${esc(group.label)}</strong>
              <span>${esc(`${formatNumber(selectedCount)} / ${formatNumber(count)}개 선택 · ${group.sampleTitle || kindLabel}`)}</span>
            </button>
            <div class="toolbar compact bulk-picker-group-actions">
              <button type="button" class="secondary slim-btn" data-bulk-select-group="${escAttr(kind)}" data-bulk-group-key="${escAttr(group.key)}">추가</button>
              <button type="button" class="secondary slim-btn" data-bulk-clear-group="${escAttr(kind)}" data-bulk-group-key="${escAttr(group.key)}" ${selectedCount ? '' : 'disabled'}>제외</button>
            </div>
          </article>
        `;
      }).join('')}
      ${hiddenCount ? `<p class="bulk-query-selection-preview-more">${esc(`+${formatNumber(hiddenCount)}개 ${kindLabel} 그룹이 더 있습니다. 검색/필터로 좁혀 선택하세요.`)}</p>` : ''}
    </div>
  `;
}

function renderBulkPickerDocRows(rows, selectedSet) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    return `<p class="empty-note">${state.bulkQuerySourceSearch.trim() ? '검색 결과가 없습니다.' : '선택 가능한 문서가 없습니다.'}</p>`;
  }
  return list
    .map((row) => {
      const sourceUri = String(row?.source_uri || '').trim();
      const selected = selectedSet.has(sourceUri);
      const title = String(row?.title || sourceUri || '제목 없음').trim();
      const sub = bulkQuerySourceSubLabel(row);
      const meta = bulkQuerySourceMetaLabel(row, { includeTags: true });
      const preview = String(row?.preview_text || '').trim();
      return `
        <article class="bulk-picker-doc-row ${selected ? 'active' : ''}">
          <button type="button" class="bulk-picker-doc-toggle" data-bulk-source-uri="${escAttr(sourceUri)}" aria-pressed="${selected ? 'true' : 'false'}">
            <span class="bulk-picker-doc-check" aria-hidden="true">${selected ? '선택' : ''}</span>
            <span class="bulk-picker-doc-copy">
              <span class="bulk-picker-doc-title-line">
                <strong>${esc(title)}</strong>
                <span class="bulk-picker-doc-type">${esc(docSourceTypeLabel(row?.source_type))}</span>
              </span>
              ${sub ? `<span class="bulk-picker-doc-path">${esc(sub)}</span>` : ''}
              ${meta ? `<span class="bulk-picker-doc-meta">${esc(meta)}</span>` : ''}
              ${preview ? `<span class="bulk-picker-doc-preview">${esc(preview)}</span>` : ''}
            </span>
          </button>
        </article>
      `;
    })
    .join('');
}

function bulkQuerySourceTypeOptions() {
  const rows = Array.isArray(state.docSources) ? state.docSources : [];
  const values = [...new Set(
    rows
      .map((row) => String(row?.source_type || '').trim())
      .filter(Boolean)
  )];
  return values.sort((left, right) => docSourceTypeLabel(left).localeCompare(docSourceTypeLabel(right), 'ko'));
}

function bulkQueryTagOptions() {
  const rows = Array.isArray(state.docSources) ? state.docSources : [];
  const values = [...new Set(
    rows.flatMap((row) => (
      Array.isArray(row?.tags)
        ? row.tags.map((tag) => String(tag || '').trim()).filter(Boolean)
        : []
    ))
  )];
  return values.sort((left, right) => left.localeCompare(right, 'ko'));
}

function selectedBulkQuerySourceSet() {
  return new Set(
    (Array.isArray(state.bulkQuerySelectedSources) ? state.bulkQuerySelectedSources : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  );
}

function currentBulkQueryScopeUsesSelection() {
  return String(state.bulkQueryScope || 'selected_sources') === 'selected_sources';
}

function moveBulkQuerySelectedSource(sourceUri, targetUri) {
  const source = String(sourceUri || '').trim();
  const target = String(targetUri || '').trim();
  const current = (Array.isArray(state.bulkQuerySelectedSources) ? state.bulkQuerySelectedSources : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  if (!source || !target || source === target) return false;
  const sourceIndex = current.indexOf(source);
  const targetIndex = current.indexOf(target);
  if (sourceIndex === -1 || targetIndex === -1) return false;
  current.splice(sourceIndex, 1);
  const nextTargetIndex = current.indexOf(target);
  current.splice(nextTargetIndex, 0, source);
  state.bulkQuerySelectedSources = current;
  return true;
}

function clearBulkQueryDragMarkers(root) {
  const host = root && typeof root.querySelectorAll === 'function' ? root : document;
  host.querySelectorAll('.bulk-query-selection-preview-row.dragging').forEach((node) => node.classList.remove('dragging'));
  host.querySelectorAll('.bulk-query-selection-preview-row.drag-target').forEach((node) => node.classList.remove('drag-target'));
}

function renderKnowledgeRecordRow(options = {}) {
  const badges = Array.isArray(options.badges) ? options.badges.filter(Boolean) : [];
  const kicker = String(options.kicker || '').trim();
  const preview = String(options.preview || '').trim();
  const sub = String(options.sub || '').trim();
  const meta = String(options.meta || '').trim();
  const attrName = String(options.targetAttrName || '').trim();
  const attrValue = String(options.targetAttrValue || '').trim();
  const actionHtml = String(options.actionsHtml || '').trim();
  const extraClass = actionHtml ? 'has-actions' : 'compact';

  return `
    <article class="knowledge-record ${options.active ? 'active' : ''} ${extraClass}">
      <button type="button" class="knowledge-record-main" ${attrName}="${escAttr(attrValue)}">
        <span class="knowledge-record-indicator ${escAttr(String(options.indicatorTone || '').trim())}" aria-hidden="true"></span>
        <span class="knowledge-record-copy">
          ${
            kicker || badges.length
              ? `
                <span class="knowledge-record-topline">
                  ${kicker ? `<span class="knowledge-record-kicker">${esc(kicker)}</span>` : ''}
                  ${
                    badges.length
                      ? badges
                          .map((badge) => `<span class="knowledge-record-flag ${escAttr(String(badge?.tone || '').trim())}">${esc(badge?.label || '')}</span>`)
                          .join('')
                      : ''
                  }
                </span>
              `
              : ''
          }
          <strong class="knowledge-record-title">${esc(options.title || '')}</strong>
          ${sub ? `<span class="knowledge-record-sub">${esc(sub)}</span>` : ''}
          ${meta ? `<span class="knowledge-record-meta">${esc(meta)}</span>` : ''}
          ${preview ? `<span class="knowledge-record-preview">${esc(preview)}</span>` : ''}
        </span>
      </button>
      ${actionHtml ? `<div class="knowledge-record-actions">${actionHtml}</div>` : ''}
    </article>
  `;
}

function reconcileBulkQuerySelection() {
  const docs = Array.isArray(state.docSources) ? state.docSources : [];
  const knownSources = new Set(docs.map((row) => String(row.source_uri || '')).filter(Boolean));
  const nextBulkSources = (Array.isArray(state.bulkQuerySelectedSources) ? state.bulkQuerySelectedSources : [])
    .map((value) => String(value || '').trim())
    .filter((value) => knownSources.has(value));
  state.bulkQuerySelectedSources = [...new Set(nextBulkSources)];
  const knownTypes = new Set(bulkQuerySourceTypeOptions());
  const knownTags = new Set(bulkQueryTagOptions());
  if (state.bulkQuerySourceTypeFilter !== 'all' && !knownTypes.has(String(state.bulkQuerySourceTypeFilter || '').trim())) {
    state.bulkQuerySourceTypeFilter = 'all';
  }
  if (state.bulkQueryTagFilter !== 'all' && !knownTags.has(String(state.bulkQueryTagFilter || '').trim())) {
    state.bulkQueryTagFilter = 'all';
  }
  if (!knownSources.has(String(state.bulkQueryDragSourceUri || '').trim())) {
    state.bulkQueryDragSourceUri = '';
  }
  if (!knownSources.has(String(state.bulkQueryDragOverSourceUri || '').trim())) {
    state.bulkQueryDragOverSourceUri = '';
  }
}

function applyInitialChatDefaults(config) {
  if (!config || state.chatInitialized) return;
  state.model = String(config?.upstream?.model || '').trim() || 'local-mvp-model';
  state.ragEnabled = config?.rag?.enabledDefault ?? true;
  state.agenticEnabled = false;
  state.docTopK = Number(config?.rag?.docTopKDefault || 20);
  state.stream = true;
  state.chatInitialized = true;
}

function activeJobCount() {
  return state.jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))).length;
}

function analysisJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'knowledge_analyze');
}

function activeAnalysisJob() {
  return analysisJobs().find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function latestCompletedAnalysisJob() {
  return analysisJobs().find((job) => String(job.status || '') === 'completed') || null;
}

function bulkQueryJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'bulk_query');
}

function activeBulkQueryJob() {
  const rows = bulkQueryJobs();
  const preferredId = String(state.activeBulkQueryJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function latestCompletedBulkQueryJob() {
  return bulkQueryJobs().find((job) => String(job.status || '') === 'completed') || null;
}

function wikiImportJobs() {
  return (Array.isArray(state.jobs) ? state.jobs : []).filter((job) => String(job.kind || '') === 'wiki_import');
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

function formatPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '-';
  return `${Math.round(number)}%`;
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

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function copyTextToClipboard(text) {
  const value = String(text || '');
  if (!value) throw new Error('copy_text_empty');
  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return true;
  }
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', 'readonly');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(area);
  if (!ok) throw new Error('copy_failed');
  return true;
}

function bulkQueryStatusLabel(status, phase = '') {
  const phaseKey = String(phase || '').trim().toLowerCase();
  const statusKey = String(status || 'queued').trim().toLowerCase();
  if (phaseKey && BULK_QUERY_STATUS_LABELS[phaseKey]) return BULK_QUERY_STATUS_LABELS[phaseKey];
  return BULK_QUERY_STATUS_LABELS[statusKey] || phaseKey || statusKey || '대기 중';
}

function summarizeBulkQueryTarget(job) {
  const payload = job?.payload && typeof job.payload === 'object' ? job.payload : {};
  const query = String(payload.query || '').trim();
  if (!query) return 'KB 생성';
  return query.length <= 88 ? query : `${query.slice(0, 85)}...`;
}

function formatElapsedShort(startedAt) {
  const base = Number(startedAt || 0);
  if (!Number.isFinite(base) || base <= 0) return '-';
  const seconds = Math.max(0, Math.round((Date.now() - base) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins <= 0) return `${secs}s`;
  if (mins < 60) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${String(mins % 60).padStart(2, '0')}m`;
}

function recentJobHistory(job, limit = 6) {
  const rows = Array.isArray(job?.history) ? job.history : [];
  const out = [];
  let lastKey = '';
  for (const row of rows) {
    const status = String(row?.status || '').trim();
    const phase = String(row?.phase || '').trim();
    const key = `${status}|${phase}`;
    if (!status || key === lastKey) continue;
    lastKey = key;
    out.push(row);
  }
  return out.slice(-limit);
}

function renderBulkQueryActivityCard(job, options = {}) {
  if (!job) return '';
  const status = String(job.status || 'queued').trim() || 'queued';
  const phase = String(job.phase || '').trim();
  const live = !TERMINAL_JOB_STATUSES.has(status);
  const tone = live ? 'warning' : jobTone(status);
  const progressText = formatJobProgress(job.progress);
  const target = summarizeBulkQueryTarget(job);
  const history = recentJobHistory(job, options.compact ? 4 : 6);
  const statsText = summarizeJobStats(job.stats);
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const resultText =
    result && Number.isFinite(Number(result?.stats?.evidence_count || result?.stats?.accepted_rows || 0))
      ? `근거 ${formatNumber(result.stats.evidence_count || result.stats.accepted_rows || 0)}개 · 단위 ${formatNumber(result.stats.unit_count || 0)}개`
      : '';

  return `
    <section class="doc-ingest-activity ${tone} ${live ? 'live' : ''}">
      <div class="doc-ingest-activity-head">
        <div>
          <p class="eyebrow">KB 생성</p>
          <h3>${esc(live ? 'KB 생성 진행 중' : 'KB 생성 결과')}</h3>
          <p class="panel-copy doc-ingest-copy">${esc(target)}</p>
        </div>
        ${
          live
            ? `
              <div class="doc-ingest-live-pill">
                <span class="doc-ingest-spinner" aria-hidden="true"></span>
                <span>${esc(bulkQueryStatusLabel(status, phase))}</span>
              </div>
            `
            : `<span class="pill ${tone}">${esc(bulkQueryStatusLabel(status, phase))}</span>`
        }
      </div>
      <div class="knowledge-fact-strip doc-ingest-facts">
        <article class="knowledge-fact">
          <span>상태</span>
          <strong>${esc(bulkQueryStatusLabel(status, phase))}</strong>
        </article>
        <article class="knowledge-fact">
          <span>경과</span>
          <strong>${esc(formatElapsedShort(job.created_at))}</strong>
        </article>
        <article class="knowledge-fact">
          <span>실행 ID</span>
          <strong>${esc(String(job.job_id || '-').slice(0, 8) || '-')}</strong>
        </article>
      </div>
      ${
        progressText
          ? `<div class="doc-ingest-progress-line">${esc(progressText)}</div>`
          : '<div class="doc-ingest-progress-line muted">구조 스캔 진행 상황을 기다리는 중입니다.</div>'
      }
      <div class="doc-ingest-source">${esc(target)}</div>
      ${statsText ? `<div class="doc-ingest-result-line">${esc(statsText)}</div>` : ''}
      ${
        history.length
          ? `
            <div class="doc-ingest-log">
              ${history
                .map((row) => `
                  <div class="doc-ingest-log-row">
                    <span class="doc-ingest-log-time">${esc(formatTime(row?.at || 0))}</span>
                    <span class="doc-ingest-log-text">${esc(bulkQueryStatusLabel(row?.status, row?.phase))}</span>
                  </div>
                `)
                .join('')}
            </div>
          `
          : ''
      }
      ${resultText ? `<div class="doc-ingest-result-line">${esc(resultText)}</div>` : ''}
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
      ${
        live && options.showHint !== false
          ? '<p class="panel-copy doc-ingest-hint">선택된 문서를 순서대로 읽으므로, 문서 수가 많으면 시간이 걸릴 수 있습니다.</p>'
          : ''
      }
    </section>
  `;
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

function renderValuePills(values, tone = 'subtle') {
  const rows = (Array.isArray(values) ? values : []).map((value) => String(value || '').trim()).filter(Boolean);
  if (!rows.length) return '<span class="empty-note">없음</span>';
  return rows.map((value) => `<span class="pill ${tone}">${esc(value)}</span>`).join('');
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
      : DEFAULT_CONTEXT_WINDOW_TOKENS,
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
      : DEFAULT_CONTEXT_WINDOW_TOKENS,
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

function bulkRunRows() {
  const activeJob = bulkQueryJobs().find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
  const resultRows = (Array.isArray(state.bulkQueryResults) ? state.bulkQueryResults : []).map((row) => ({
    jobId: String(row?.job_id || '').trim(),
    query: String(row?.query || '').trim(),
    outputFormat: String(row?.output_format || '').trim(),
    scanUnit: String(row?.scan_unit || '').trim(),
    scope: String(row?.scope || '').trim(),
    sourceCount: Number(row?.source_count || 0),
    unitCount: Number(row?.unit_count || 0),
    acceptedRows: Number(row?.evidence_count || row?.accepted_rows || 0),
    completedAt: String(row?.completed_at || '').trim(),
    savedResultUri: String(row?.saved_result_uri || '').trim(),
    savedResultTitle: String(row?.saved_result_title || '').trim(),
    updatedAt: resolveMessageTimestamp(row?.completed_at, 0),
    active: false,
    statusLabel: '완료'
  })).filter((row) => row.jobId);

  if (activeJob) {
    const activeJobId = String(activeJob?.job_id || '').trim();
    if (activeJobId && !resultRows.some((row) => row.jobId === activeJobId)) {
      resultRows.unshift({
        jobId: activeJobId,
        query: String(activeJob?.payload?.query || '').trim(),
        outputFormat: String(activeJob?.payload?.outputFormat || '').trim(),
        scanUnit: String(activeJob?.payload?.scanUnit || '').trim(),
        scope: String(activeJob?.payload?.scope || '').trim(),
        sourceCount: Number(activeJob?.progress?.total || activeJob?.stats?.source_count || 0),
        unitCount: Number(activeJob?.stats?.unit_count || 0),
        acceptedRows: Number(activeJob?.stats?.evidence_count || activeJob?.stats?.accepted_rows || 0),
        completedAt: '',
        savedResultUri: '',
        savedResultTitle: '',
        updatedAt: resolveMessageTimestamp(activeJob?.updated_at, Date.now()),
        active: true,
        statusLabel: bulkQueryStatusLabel(activeJob.status, activeJob.phase)
      });
    }
  }

  resultRows.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0));
  return resultRows;
}

function currentBulkRunId() {
  const selectedId = String(state.selectedBulkQueryRunId || '').trim();
  if (selectedId) return selectedId;
  const resultId = String(state.activeBulkQueryResult?.job_id || '').trim();
  if (resultId) return resultId;
  const activeJobId = String(state.activeBulkQueryJobId || '').trim();
  if (activeJobId) return activeJobId;
  return String(bulkRunRows()[0]?.jobId || '').trim();
}

function filteredBulkRuns() {
  const rows = bulkRunRows();
  const query = String(state.bulkRunQuery || '').trim().toLowerCase();
  if (!query) return rows;
  return rows.filter((row) => {
    const haystack = [
      row.query,
      row.statusLabel,
      row.scope,
      row.outputFormat,
      row.scanUnit,
      row.savedResultTitle
    ].join(' ').toLowerCase();
    return haystack.includes(query);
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

function setView(view) {
  const nextView = view === 'bulkQuery' ? 'workspace' : view === 'operations' ? 'admin' : view;
  state.view = Object.prototype.hasOwnProperty.call(VIEW_META, nextView) ? nextView : 'workspace';
  document.body.classList.remove('nav-open');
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
  const docChars = syncAdminRangePair('adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange', {
    min: 2000,
    max: MAX_CONTEXT_BUDGET_CHARS,
    step: 1000,
    fallback: 52000
  });

  setInfo('adminDocTopKDefaultHint', `Wiki 후보 ${formatNumber(docTopK || 0)}개`);
  setInfo('adminContextMaxCharsTotalHint', `총 ${formatCharsCompact(totalChars)}`);
  setInfo('adminContextDocsMaxCharsHint', `Wiki ${formatCharsCompact(docChars)}`);

  const logRotateBytesField = document.getElementById('adminLogRotateMaxBytes');
  const logRotateBytes = previewMegabytesToBytes(logRotateBytesField?.value, 20 * BYTES_PER_MB);
  setInfo('adminLogRotateMaxBytesHint', `${formatBytesCompact(logRotateBytes)} 단위`);
  renderAdminVectorStatus();
  renderAdminWikiSystemPanel();
}

function embeddingProviderLabel(value) {
  const provider = String(value || 'disabled').trim();
  if (provider === 'openai_compatible') return 'OpenAI-compatible';
  return 'Disabled';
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
  const providerField = document.getElementById('adminWikiEmbeddingProvider');
  const modelField = document.getElementById('adminWikiEmbeddingModel');
  const dimsField = document.getElementById('adminWikiEmbeddingDimensions');
  const cutoffField = document.getElementById('adminWikiSemanticScoreThreshold');
  const semanticEnabled = enabledField ? Boolean(enabledField.checked) : wiki.semanticSearchEnabled !== false;
  const provider = providerField ? String(providerField.value || 'disabled') : String(wiki.embeddingProvider || 'disabled');
  const model = modelField ? String(modelField.value || '') : String(wiki.embeddingModel || '');
  const dimensions = previewPositiveInt(dimsField?.value, Number(wiki.embeddingDimensions || 0), 0);
  const scoreCutoff = previewUnitNumber(cutoffField?.value, Number(wiki.semanticScoreThreshold ?? 0.7));
  const supportEnabled = Boolean(support.embeddingEnabled);
  const lanceOk = Boolean(support.lanceOk ?? state.status?.lanceEnabled);
  const reason = String(support.reason || (semanticEnabled && provider !== 'disabled' ? 'pending_status' : 'embedding_disabled'));
  const pending = Number(stats.vectorPending || 0);
  const failed = Number(stats.vectorFailed || 0);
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
      </div>
    </section>
    ${adminMiniStatHtml('LanceDB', lanceOk ? 'Ready' : 'Missing', support.loadedName || 'native module', lanceOk ? 'good' : 'warning')}
    ${adminMiniStatHtml('Vector', statusValue, supportEnabled ? 'search enabled' : reason || 'disabled', statusTone)}
    ${adminMiniStatHtml('Cutoff', scoreCutoff > 0 ? scoreCutoff.toFixed(2) : 'Off', 'semantic score', '')}
    ${adminMiniStatHtml('Queue', formatNumber(pending), `${formatNumber(failed)} failed`, failed ? 'warning' : '')}
    ${adminMiniStatHtml('Table', tableName || '-', tableName ? 'active schema' : 'not created', '')}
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
}

function renderAdminWikiSystemPanel() {
  const host = document.getElementById('adminWikiSystemPanel');
  if (!host) return;
  const schemaDoc = wikiDocByPath('schema.md');
  const logDoc = wikiDocByPath('log.md');
  host.innerHTML = `
    <section class="panel admin-section-panel admin-wiki-system-card">
      <div class="admin-panel-head">
        <div>
          <p class="eyebrow">WIKI SYSTEM</p>
          <h2>Schema / Log</h2>
        </div>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-admin-refresh-wiki-system="1">다시 읽기</button>
          <button type="button" data-admin-save-wiki-schema="1" ${schemaDoc ? '' : 'disabled'}>Schema 저장</button>
        </div>
      </div>
      <div class="field-grid two admin-wiki-system-grid">
        <label class="field knowledge-body-field">
          <span>Schema</span>
          <textarea id="adminWikiSchemaBody">${esc(schemaDoc?.body_markdown || '')}</textarea>
        </label>
        <label class="field knowledge-body-field">
          <span>Log</span>
          <textarea id="adminWikiLogBody" readonly>${esc(logDoc?.body_markdown || '')}</textarea>
        </label>
      </div>
    </section>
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

function renderMenu() {
  const container = document.getElementById('menu');
  if (!container) return;
  container.innerHTML = MENU.map((item) => {
    const active = state.view === item.key ? 'active' : '';
    return `
      <button type="button" class="menu-item ${active}" data-view="${item.key}">
        <span class="menu-item-label">${esc(item.label)}</span>
        <span class="menu-item-detail">${esc(item.detail)}</span>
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
      <section class="panel admin-sticky-actions admin-command-bar">
        <div class="admin-title-stack">
          <p class="eyebrow">ADMIN</p>
          <h2>Admin</h2>
        </div>
        <div class="admin-command-side">
          <span id="adminNotice" class="notice neutral">설정을 불러오는 중입니다.</span>
          <div class="toolbar wrap">
            <button type="button" id="loadConfigBtn" class="secondary">다시 읽기</button>
            <button type="button" id="resetConfigDraftBtn" class="secondary">폼 되돌리기</button>
            <button type="button" id="saveConfigBtn">설정 저장</button>
          </div>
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
          <div class="field-grid two">
            <label class="field two-col">
              <span>Base URL</span>
              <input id="adminBaseUrl" placeholder="https://openwebui.example.com" />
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

function adminRagSettingsHtml() {
  return `
        <section class="panel admin-section-panel admin-rag-card">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">RAG</p>
              <h2>기본 RAG</h2>
            </div>
          </div>
          <div class="field-grid two">
            <label class="field checkbox-field two-col">
              <span>기본 RAG 활성화</span>
              <input id="adminRagEnabledDefault" type="checkbox" />
            </label>
            <label class="field admin-range-field">
              <span>Wiki Top-K</span>
              <div class="admin-range-control">
                <input id="adminDocTopKDefault" type="number" min="1" max="50" value="20" />
                <input id="adminDocTopKDefaultRange" type="range" min="1" max="50" step="1" value="20" />
              </div>
              <span id="adminDocTopKDefaultHint" class="admin-field-hint"></span>
            </label>
            <label class="field admin-range-field">
              <span>총 컨텍스트</span>
              <div class="admin-range-control">
                <input id="adminContextMaxCharsTotal" type="number" min="4000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="64000" />
                <input id="adminContextMaxCharsTotalRange" type="range" min="4000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="64000" />
              </div>
              <span id="adminContextMaxCharsTotalHint" class="admin-field-hint"></span>
            </label>
            <label class="field admin-range-field">
              <span>Wiki 컨텍스트</span>
              <div class="admin-range-control">
                <input id="adminContextDocsMaxChars" type="number" min="2000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="52000" />
                <input id="adminContextDocsMaxCharsRange" type="range" min="2000" max="${MAX_CONTEXT_BUDGET_CHARS}" step="1000" value="52000" />
              </div>
              <span id="adminContextDocsMaxCharsHint" class="admin-field-hint"></span>
            </label>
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
            <div class="toolbar wrap">
              <button type="button" class="secondary" id="adminRetryVectorSyncBtn">대기열 재시도</button>
              <button type="button" id="adminRebuildVectorIndexBtn">Vector 재색인</button>
            </div>
          </div>
          <div class="field-grid two">
            <label class="field checkbox-field two-col">
              <span>Semantic search</span>
              <input id="adminWikiSemanticSearchEnabled" type="checkbox" />
            </label>
            <label class="field">
              <span>Score cutoff</span>
              <input id="adminWikiSemanticScoreThreshold" type="number" min="0" max="1" step="0.01" value="0.7" />
            </label>
            <label class="field">
              <span>Provider</span>
              <select id="adminWikiEmbeddingProvider">
                <option value="disabled">disabled</option>
                <option value="openai_compatible">openai_compatible</option>
              </select>
            </label>
            <label class="field">
              <span>Model</span>
              <input id="adminWikiEmbeddingModel" placeholder="text-embedding-3-small" />
            </label>
            <label class="field">
              <span>Dimensions</span>
              <input id="adminWikiEmbeddingDimensions" type="number" min="0" value="0" />
            </label>
            <label class="field">
              <span>Base URL</span>
              <input id="adminWikiEmbeddingBaseUrl" placeholder="https://api.example.com/v1" />
            </label>
            <label class="field">
              <span>Token env</span>
              <input id="adminWikiEmbeddingTokenEnv" placeholder="UPSTREAM_BEARER_TOKEN" />
            </label>
            <label class="field">
              <span>Timeout(ms)</span>
              <input id="adminWikiEmbeddingTimeoutMs" type="number" min="1000" value="60000" />
            </label>
            <label class="field checkbox-field two-col">
              <span>Local rerank</span>
              <input id="adminWikiRerankEnabled" type="checkbox" />
            </label>
            <label class="field two-col">
              <span>Rerank model</span>
              <input id="adminWikiRerankModel" placeholder="woxpas-ai/bge-reranker-v2-m3-onnx" />
            </label>
            <label class="field">
              <span>Rerank candidates</span>
              <input id="adminWikiRerankCandidateLimit" type="number" min="1" max="100" value="24" />
            </label>
            <label class="field">
              <span>Rerank batch</span>
              <input id="adminWikiRerankBatchSize" type="number" min="1" max="32" value="8" />
            </label>
            <label class="field">
              <span>Rerank max tokens</span>
              <input id="adminWikiRerankMaxLength" type="number" min="64" max="2048" value="512" />
            </label>
            <label class="field">
              <span>Rerank timeout(ms)</span>
              <input id="adminWikiRerankTimeoutMs" type="number" min="1000" value="20000" />
            </label>
            <label class="field">
              <span>Rerank weight</span>
              <input id="adminWikiRerankScoreWeight" type="number" min="0" max="1" step="0.05" value="0.8" />
            </label>
            <label class="field checkbox-field">
              <span>Remote model download</span>
              <input id="adminWikiRerankAllowRemoteModels" type="checkbox" />
            </label>
            <label class="field">
              <span>Rerank dtype</span>
              <input id="adminWikiRerankDtype" placeholder="q8" />
            </label>
          </div>
          <span id="adminVectorNotice" class="notice neutral">Embedding 상태를 준비 중입니다.</span>
          <div id="adminVectorStatusGrid" class="model-meta-grid admin-vector-status-grid"></div>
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

function adminAdvancedSettingsHtml() {
  return `
      <section class="panel admin-section-panel admin-advanced-control-panel">
        <div class="admin-panel-head">
          <div>
            <p class="eyebrow">ADVANCED</p>
            <h2>고급 설정</h2>
          </div>
        </div>
        <p class="panel-copy">검색 조립, 연결 제한, 로그 보관처럼 자주 바꾸지 않는 값을 한 화면에서 바로 조정합니다.</p>
      </section>

      <div id="adminAdvancedSections" class="admin-advanced-zone">
        <div class="admin-advanced-grid">
          <section class="panel admin-advanced-panel" data-admin-advanced-block="retrieval">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">RETRIEVAL</p>
                <h2>검색 조립</h2>
              </div>
            </div>
            <div class="field-grid two">
              <label class="field">
                <span>최종 Context Chunk 수</span>
                <input id="adminFinalContextChunkCount" type="number" min="1" value="12" />
              </label>
              <label class="field checkbox-field">
                <span>Reverse Packing</span>
                <input id="adminReversePacking" type="checkbox" />
              </label>
              <label class="field">
                <span>Source Diversity Cap</span>
                <input id="adminSourceDiversityCap" type="number" min="1" value="2" />
              </label>
            </div>
          </section>

          <section class="panel admin-advanced-panel" data-admin-advanced-block="runtime">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">NETWORK</p>
                <h2>연결과 로그</h2>
              </div>
            </div>
            <div class="field-grid two">
              <label class="field">
                <span>API Timeout(ms)</span>
                <input id="adminUpstreamTimeoutMs" type="number" min="1" value="60000" />
              </label>
              <label class="field">
                <span>Level</span>
                <select id="adminLogLevel">
                  <option value="OFF">OFF</option>
                  <option value="ERROR">ERROR</option>
                  <option value="INFO">INFO</option>
                  <option value="DEBUG">DEBUG</option>
                </select>
              </label>
              <label class="field">
                <span>Rotate Max Size</span>
                <div class="admin-unit-input">
                  <input id="adminLogRotateMaxBytes" type="number" min="1" step="1" value="20" />
                  <span class="admin-unit-pill">MB</span>
                </div>
                <span id="adminLogRotateMaxBytesHint" class="admin-field-hint"></span>
              </label>
              <label class="field">
                <span>Rotate Max Files</span>
                <input id="adminLogRotateMaxFiles" type="number" min="1" value="5" />
              </label>
            </div>
          </section>
        </div>
      </div>
  `;
}

function renderViews() {
  const workspace = document.getElementById('view-workspace');
  const knowledge = document.getElementById('view-knowledge');
  const admin = document.getElementById('view-admin');

  workspace.innerHTML = `
    <div class="workspace-shell">
      <section class="panel workspace-session-panel">
        <div class="workspace-session-header">
          <div class="workspace-session-title-block">
            <p class="eyebrow">WIKI RAG</p>
            <h2>Workspace</h2>
          </div>
          <div class="segmented-control workspace-mode-switch">
            <button type="button" class="secondary" data-workspace-mode="chat">대화</button>
            <button type="button" class="secondary" data-workspace-mode="bulk">KB 생성</button>
          </div>
        </div>
        <div id="workspaceChatControls" class="workspace-mode-panel">
          <div class="workspace-mode-panel-head">
            <div class="workspace-mode-panel-actions">
              <span id="workspaceChatControlsNotice" class="pill subtle workspace-runtime-summary-pill">Balanced · Wiki RAG · Wiki 20</span>
              <button type="button" class="secondary slim-btn workspace-chat-controls-toggle" id="toggleWorkspaceChatControlsBtn" aria-expanded="true">설정 숨기기</button>
            </div>
          </div>
          <section id="workspaceChatControlsPanel" class="workspace-chat-controls-panel">
            <div class="workspace-chat-controls-grid">
              <section class="workspace-runtime-card workspace-runtime-model-card">
                <span class="workspace-runtime-label">모델</span>
                <label class="field compact-field workspace-session-model-field model-select-field">
                  <span>모델</span>
                  <div class="workspace-session-model-inline">
                    <select id="workspaceModelSelect"></select>
                    <button type="button" class="secondary slim-btn" id="refreshModelListBtn">모델 새로고침</button>
                  </div>
                </label>
                <span id="workspaceModelNotice" class="notice neutral workspace-session-notice">모델 목록을 준비 중입니다.</span>
              </section>
              <section class="workspace-runtime-card workspace-runtime-tuning-card workspace-runtime-controls-block">
                <div class="workspace-runtime-tuning-head">
                  <span class="workspace-runtime-label">Wiki RAG 설정</span>
                  <div class="preset-row workspace-runtime-presets">
                  ${Object.keys(SESSION_PRESETS)
                    .map(
                      (key) =>
                        `<button type="button" class="session-preset" data-session-preset="${escAttr(key)}">${esc(SESSION_PRESET_LABELS[key] || key)}</button>`
                    )
                    .join('')}
                  </div>
                </div>
                <div class="workspace-runtime-inline-controls">
                  <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                    <span>RAG</span>
                    <input id="sessionRagEnabled" type="checkbox" />
                  </label>
                  <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                    <span>Stream</span>
                    <input id="sessionStream" type="checkbox" />
                  </label>
                </div>
                <div class="workspace-topk-grid">
                  <label class="field compact-field workspace-range-field">
                    <span>Wiki Top-K</span>
                    <div class="workspace-range-control">
                      <input id="sessionDocTopK" type="number" min="1" max="50" />
                      <input id="sessionDocTopKRange" type="range" min="1" max="50" step="1" />
                    </div>
                  </label>
                </div>
              </section>
            </div>
          </section>
        </div>
        <div id="workspaceBulkControls" class="workspace-mode-panel hidden">
          <div class="workspace-mode-panel-head">
            <div class="workspace-mode-panel-copy">
              <span class="workspace-runtime-label">KB 생성 설정</span>
              <h3>KB 생성 설정</h3>
            </div>
            <div class="workspace-mode-panel-actions">
              <span id="workspaceBulkControlsNotice" class="pill subtle workspace-runtime-summary-pill">선택 문서를 확인한 뒤 답변 문서를 생성하세요.</span>
              <button type="button" class="secondary slim-btn" id="toggleWorkspaceBulkControlsBtn" aria-expanded="false">KB 생성 설정 펼치기</button>
            </div>
          </div>
          <section id="workspaceBulkControlsPanel" class="workspace-runtime-card workspace-bulk-controls" hidden>
            <div class="workspace-runtime-compact-grid bulk-query-runtime-grid">
              <section class="workspace-runtime-card workspace-runtime-bulk-form-card">
                <div class="field-grid two">
                  <label class="field compact-field">
                    <span>대상 레이어</span>
                    <select id="bulkQuerySourceLayer">
                      <option value="all">Raw + Wiki</option>
                      <option value="raw">Raw</option>
                      <option value="wiki">Wiki</option>
                    </select>
                  </label>
                  <label class="field compact-field">
                    <span>실행 범위</span>
                    <select id="bulkQueryScope">
                      <option value="selected_sources">선택 문서</option>
                      <option value="all_sources">전체 문서</option>
                    </select>
                  </label>
                  <label class="field compact-field">
                    <span>생성 결과</span>
                    <input value="단일 Wiki 답변 문서" readonly />
                  </label>
                </div>
              </section>
            </div>
            <section id="bulkQuerySelectionPanel" class="workspace-runtime-card bulk-query-selection-card"></section>
          </section>
        </div>
      </section>

      <section class="panel conversation-panel chat-stage-panel">
        <div class="conversation-stage-head">
          <div>
            <p id="workspaceConversationEyebrow" class="eyebrow">대화</p>
            <h2 id="workspaceConversationTitle">대화 작업면</h2>
            <p id="conversationThreadLabel" class="conversation-thread-label">기본 대화 · 0개 메시지</p>
          </div>
          <div id="conversationStatusStrip" class="conversation-status-strip"></div>
        </div>
        <div class="chat-scroll-wrap">
          <div id="chatMessages" class="messages chat-messages"></div>
        </div>

        <div class="composer-shell" data-workspace-mode="chat">
          <label class="composer-field">
            <span id="workspaceComposerLabel" class="composer-label">질문</span>
            <div id="chatAttachmentPreview" class="chat-attachment-preview hidden"></div>
            <div class="composer-input-shell">
              <textarea id="chatPrompt" placeholder="메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈"></textarea>
              <button type="button" id="attachChatImageBtn" class="composer-attach-btn" title="Attach image" aria-label="Attach image">
                <span aria-hidden="true">+</span>
              </button>
              <input id="chatImageInput" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden />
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
              <button type="button" class="secondary hidden" id="workspaceCopyResultBtn" data-bulk-copy-result="markdown">문서 복사</button>
              <button type="button" class="secondary hidden" id="workspaceSaveResultBtn" data-bulk-save-result="">문서로 저장</button>
              <button type="button" class="danger hidden" id="workspaceCancelBtn" data-bulk-cancel-job="">취소</button>
            </div>
          </div>
        </div>
      </section>

    </div>
    <div id="bulkQueryModalHost"></div>
  `;
  syncWorkspaceStatusPanel();

  knowledge.innerHTML = `
    <section class="panel knowledge-shell-panel">
      <div class="knowledge-shell-header">
        <div class="knowledge-shell-toolbar">
          <div class="knowledge-shell-title-block">
            <p class="eyebrow">LLM WIKI</p>
            <h2>Knowledge</h2>
          </div>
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
          <div class="knowledge-status-panel">
            <span id="ingestResultNotice" class="notice neutral">작업을 실행하면 상태가 여기에 표시됩니다.</span>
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
        <section class="admin-subpage" data-admin-section-panel="runtime">
          <div class="admin-config-grid">
            ${adminConnectionSettingsHtml()}
            ${adminTokenSettingsHtml()}
          </div>
        </section>
        <section class="admin-subpage" data-admin-section-panel="retrieval">
          <div class="admin-config-grid">
            ${adminRagSettingsHtml()}
            ${adminVectorSettingsHtml()}
          </div>
        </section>
        <section class="admin-subpage" data-admin-section-panel="history">
          ${adminHistoryReviewHtml()}
        </section>
        <section class="admin-subpage" data-admin-section-panel="wiki-system">
          <div id="adminWikiSystemPanel"></div>
        </section>
        <section class="admin-subpage" data-admin-section-panel="advanced">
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
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderAdminUi();
  renderAdminOverview();
  renderBulkQuerySummary();
  renderBulkQuerySelectionPanel();
  renderWorkspaceConversation();
  renderBulkQueryPickerModal();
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
        <button type="button" class="thread-item ${active}" data-thread-id="${escAttr(row.threadId)}" title="${escAttr(`${title} · ${preview} · ${row.threadId}`)}">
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

function renderBulkRunList() {
  const list = document.getElementById('threadList');
  const countPill = document.getElementById('threadCountPill');
  const currentPill = document.getElementById('currentThreadPill');
  const searchInput = document.getElementById('threadSearch');
  if (!list || !countPill || !currentPill) return;
  if (searchInput && searchInput.value !== state.bulkRunQuery) {
    searchInput.value = state.bulkRunQuery;
  }

  const allRows = bulkRunRows();
  const rows = filteredBulkRuns();
  const activeId = currentBulkRunId();

  countPill.textContent = state.bulkRunQuery.trim() ? `${rows.length}/${allRows.length}` : `${rows.length}개`;
  currentPill.textContent = activeId || '-';
  currentPill.title = activeId || '';

  if (!rows.length) {
    list.innerHTML = `<p class="empty-note">${state.bulkRunQuery.trim() ? '검색 결과가 없습니다.' : 'KB 생성 결과가 아직 없습니다.'}</p>`;
    return;
  }

  list.innerHTML = rows
    .map((row) => {
      const active = row.jobId === activeId ? 'active' : '';
      const title = row.query || 'KB 생성';
      const scopeMeta = bulkScopeMeta(row.scope);
      const count = row.active ? row.statusLabel : `근거 ${formatNumber(row.acceptedRows || 0)}개`;
      const preview = [
        row.scope ? scopeMeta.label : '',
        Number.isFinite(Number(row.sourceCount)) ? `문서 ${formatNumber(row.sourceCount)}개` : '',
        row.savedResultUri ? '저장됨' : ''
      ].filter(Boolean).join(' · ');
      const when = row.active ? formatTime(row.updatedAt || Date.now()) : formatTime(row.updatedAt || row.completedAt || 0);
      return `
        <button type="button" class="thread-item ${active}" data-bulk-job-id="${escAttr(row.jobId)}">
          <span class="thread-item-title-row">
            <span class="thread-item-title">${esc(title)}</span>
            <span class="thread-item-count">${esc(count)}</span>
          </span>
          <span class="thread-item-preview">${esc(preview || 'KB 생성')}</span>
          <span class="thread-item-time">${esc(when || '-')}</span>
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
  const bulkMode = currentWorkspaceMode() === 'bulk';

  if (navActions) navActions.classList.toggle('hidden', !workspaceViewActive);
  if (navThreadPanel) navThreadPanel.classList.toggle('hidden', !workspaceViewActive);
  if (!workspaceViewActive) return;
  if (currentRow) currentRow.classList.toggle('hidden', !bulkMode);

  if (newButton) {
    newButton.textContent = bulkMode ? '+ 새 KB 생성' : '+ 새 대화';
  }
  if (sectionLabel) {
    sectionLabel.textContent = bulkMode ? 'KB ANSWERS' : 'CONVERSATIONS';
  }
  if (searchLabel) {
    searchLabel.textContent = bulkMode ? 'KB 생성 검색' : '대화 검색';
  }
  if (currentLabel) {
    currentLabel.textContent = bulkMode ? '현재 생성' : '현재 스레드';
  }
  if (searchInput) {
    searchInput.placeholder = bulkMode ? 'KB 생성 검색' : '대화 검색';
  }

  if (bulkMode) {
    renderBulkRunList();
    return;
  }
  renderThreadList();
}

function renderMessages(options = {}) {
  const box = document.getElementById('chatMessages');
  if (!box) return;

  const scrollEl = workspaceChatScrollElement(box);
  const forceScrollToBottom = Boolean(options.forceScrollToBottom) &&
    (Boolean(options.forceScrollFromAnyPosition) || shouldKeepScrollAtBottom(scrollEl, 24));
  const combined = [...state.messages, ...state.pendingMessages];
  const hasStreamingMessage = combined.some((msg) => Boolean(msg?.streaming));
  const shouldStickToBottom = hasStreamingMessage;
  const previousScrollTop = workspaceChatScrollTopBeforeRender(scrollEl);

  if (!combined.length) {
    box.innerHTML = emptyConversationHtml();
    bindEmptyConversationActions(box);
  } else if (window.ChatMarkdownViewer?.renderConversation) {
    window.ChatMarkdownViewer.renderConversation(box, {
      messages: combined.map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const ragTrace = messageRagTrace(msg);
        const thinking = role === 'assistant' ? messageThinkingContent(msg) : '';
        const content = role === 'assistant'
          ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
          : String(msg.content || '');
        return {
          id: String(msg.message_id || msg.id || `${msg.created_at || 'msg'}-${role}`),
          role,
          content,
          thinking,
          created_at: msg.created_at,
          streaming: Boolean(msg.streaming),
          attachments: role === 'user' ? messageAttachments(msg) : [],
          citations: role === 'assistant' ? buildRagCitationMap(ragTrace) : {}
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
          ? stripDuplicateThinkingContent(`${agenticPrelude(msg)}${citationAuditPrelude(msg)}${String(msg.content || '')}`, thinking)
          : String(msg.content || '');
        const attachments = role === 'user' ? messageAttachments(msg) : [];
        const attachmentHtml = attachments.length
          ? `<div class="message-attachments">${attachments.map((attachment) => {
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

  restoreWorkspaceChatScrollAfterRender(workspaceChatScrollElement(box), {
    forceScrollToBottom,
    shouldStickToBottom,
    previousScrollTop,
    scrollFrameCount: hasStreamingMessage ? 8 : 2
  });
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
  modal.dataset.chatCitationClose = 'backdrop';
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
    const backdropTarget = event.target === modal && modal.dataset.chatCitationClose === 'backdrop';
    if (closeTarget || backdropTarget) {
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
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeChatCitationModal();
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

function renderBulkQuerySummary() {
  const el = document.getElementById('bulkQuerySummary');
  if (!el) return;
  const totalDocs = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const selectedDocs = selectedBulkQueryRows().length;
  const bulkJob = activeBulkQueryJob();
  const bulkResults = Array.isArray(state.bulkQueryResults) ? state.bulkQueryResults.length : 0;
  const latestBulkAt = state.bulkQueryResults?.[0]?.completed_at || '';
  const activeResult = state.activeBulkQueryResult;
  const sourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;

  el.innerHTML = [
    metricCardHtml(
      '실행 범위',
      currentBulkQueryScopeUsesSelection() ? `${formatNumber(selectedDocs)}개` : `${formatNumber(totalDocs)}개`,
      currentBulkQueryScopeUsesSelection() ? `${sourceLayerLabel} 선택 문서만 순차 스캔` : `${sourceLayerLabel} 전체 문서를 순차 스캔`,
      currentBulkQueryScopeUsesSelection() && selectedDocs === 0 ? 'warning' : ''
    ),
    metricCardHtml(
      '생성 방식',
      '단일 Wiki 문서',
      '질의 답변 자동 저장',
      ''
    ),
    metricCardHtml(
      '실행 상태',
      bulkJob ? bulkQueryStatusLabel(bulkJob.status, bulkJob.phase) : bulkResults ? `${formatNumber(bulkResults)}개` : '대기 중',
      bulkJob
        ? formatJobProgress(bulkJob.progress) || summarizeJobStats(bulkJob.stats) || summarizeBulkQueryTarget(bulkJob)
        : latestBulkAt
          ? `${safeDateLabel(latestBulkAt)} · 최근 결과 ${formatNumber(bulkResults)}건`
          : '실행 전',
      bulkJob ? 'warning' : bulkResults ? 'good' : ''
    ),
    metricCardHtml(
      '최근 결과',
      activeResult ? `근거 ${formatNumber(activeResult?.stats?.evidence_count || activeResult?.stats?.accepted_rows || 0)}개` : '-',
      activeResult ? `단위 ${formatNumber(activeResult?.stats?.unit_count || 0)}개 · ${safeDateLabel(activeResult.completed_at)}` : '아직 결과 없음',
      activeResult ? 'good' : ''
    )
  ].join('');
  renderSidebarSummary();
}

function renderStageSummary(targetId, summary) {
  const el = document.getElementById(targetId);
  if (!el) return;
  const info = summary || {};
  el.innerHTML = [
    stagePillHtml('탭', info.tabLabel || '-', ''),
    stagePillHtml('선택', info.selectionLabel || '선택 없음', info.hasSelection ? 'good' : 'muted'),
    stagePillHtml('결과', info.resultLabel || '-', ''),
    stagePillHtml('작업', info.jobLabel || '0', Number(info.jobCount || 0) > 0 ? 'warning' : 'good')
  ].join('');
}

function renderBulkQueryStageSummary(summary) {
  renderStageSummary('bulkQueryStageSummary', summary);
}

function renderWorkspaceModeUi() {
  const mode = currentWorkspaceMode();
  const bulkMode = mode === 'bulk';
  const compactViewport = isCompactWorkspaceViewport();
  const chatControlsExpanded = workspaceChatControlsExpanded();
  const chatControls = document.getElementById('workspaceChatControls');
  const chatControlsPanel = document.getElementById('workspaceChatControlsPanel');
  const chatToggle = document.getElementById('toggleWorkspaceChatControlsBtn');
  const bulkControls = document.getElementById('workspaceBulkControls');
  const bulkControlsPanel = document.getElementById('workspaceBulkControlsPanel');
  const bulkToggle = document.getElementById('toggleWorkspaceBulkControlsBtn');
  const eyebrow = document.getElementById('workspaceConversationEyebrow');
  const title = document.getElementById('workspaceConversationTitle');
  const composerLabel = document.getElementById('workspaceComposerLabel');
  const shell = document.querySelector('.workspace-shell');
  const conversationPanel = document.querySelector('.conversation-panel');
  const composerShell = document.querySelector('.composer-shell');

  document.querySelectorAll('[data-workspace-mode]').forEach((button) => {
    const active = button.dataset.workspaceMode === mode;
    button.classList.toggle('active', active);
  });

  if (shell) shell.dataset.workspaceMode = mode;
  if (conversationPanel) conversationPanel.dataset.workspaceMode = mode;
  if (composerShell) composerShell.dataset.workspaceMode = mode;
  if (chatControls) {
    chatControls.classList.toggle('hidden', bulkMode);
    chatControls.hidden = bulkMode;
  }
  if (chatControlsPanel) {
    const shouldShowChatPanel = !bulkMode && chatControlsExpanded;
    chatControlsPanel.hidden = !shouldShowChatPanel;
    chatControlsPanel.classList.toggle('hidden', !shouldShowChatPanel);
  }
  if (chatToggle) {
    chatToggle.hidden = bulkMode || !compactViewport;
    chatToggle.textContent = chatControlsExpanded ? '설정 숨기기' : '설정 보기';
    chatToggle.setAttribute('aria-expanded', String(chatControlsExpanded));
  }
  if (bulkControls) {
    bulkControls.classList.toggle('hidden', !bulkMode);
    bulkControls.hidden = !bulkMode;
  }
  if (bulkControlsPanel) {
    const shouldShowBulkPanel = bulkMode && state.workspaceControlsExpanded;
    bulkControlsPanel.hidden = !shouldShowBulkPanel;
    bulkControlsPanel.classList.toggle('hidden', !shouldShowBulkPanel);
  }
  if (bulkToggle) {
    bulkToggle.textContent = state.workspaceControlsExpanded ? 'KB 생성 설정 접기' : 'KB 생성 설정 펼치기';
    bulkToggle.setAttribute('aria-expanded', String(state.workspaceControlsExpanded));
  }
  if (eyebrow) eyebrow.textContent = bulkMode ? 'KB 생성' : '대화';
  if (title) title.textContent = bulkMode ? 'KB 생성 작업면' : '대화 작업면';
  if (composerLabel) composerLabel.textContent = bulkMode ? '질의' : '질문';
  renderChatAttachmentPreview();
  renderWorkspaceTuningUi();
  resizeWorkspacePrompt();
}

function renderWorkspaceConversation(options = {}) {
  renderWorkspaceModeUi();
  if (currentWorkspaceMode() === 'bulk') {
    renderBulkQueryConversation(options);
    return;
  }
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
  const rerankEnabledField = document.getElementById('adminWikiRerankEnabled');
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
  const timeoutMs = previewPositiveInt(document.getElementById('adminUpstreamTimeoutMs')?.value, cfg.provider?.upstreamTimeoutMs || 60000);
  const rerankEnabled = rerankEnabledField ? Boolean(rerankEnabledField.checked) : cfg.wiki?.rerankEnabled === true;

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
      state.status?.wikiVectorSupport?.embeddingEnabled ? 'Enabled' : 'Disabled',
      state.status?.wikiVectorSupport?.reason || state.status?.wikiVectorSupport?.embeddingProvider || 'disabled',
      state.status?.wikiVectorSupport?.embeddingEnabled ? 'good' : '',
      rerankEnabled ? 'rerank on' : (state.status?.wikiVectorSupport?.lanceOk ? 'lancedb ready' : 'lancedb check')
    )
  ].join('');
  renderAdminVectorStatus();
}

function activeBulkQueryNotice() {
  const activeJob = activeBulkQueryJob();
  if (activeJob) {
    const phase = bulkQueryStatusLabel(activeJob.status, activeJob.phase);
    const progress = formatJobProgress(activeJob.progress);
    const traceEvent = String(activeJob.meta?.last_trace?.event || '').trim();
    return {
      tone: 'warning',
      text: [phase, progress, traceEvent ? `event ${traceEvent}` : '']
        .filter(Boolean)
        .join(' · ')
    };
  }
  const result = state.activeBulkQueryResult;
  if (result && typeof result === 'object') {
    return {
      tone: 'good',
      text: [
        `마지막 실행 ${safeDateLabel(result.completed_at)}`,
        Number.isFinite(Number(result?.stats?.evidence_count || result?.stats?.accepted_rows)) ? `근거 ${formatNumber(result.stats.evidence_count || result.stats.accepted_rows)}개` : '',
        Number.isFinite(Number(result?.stats?.unit_count)) ? `단위 ${formatNumber(result.stats.unit_count)}개` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    };
  }
  return {
    tone: 'neutral',
    text: 'KB 생성 결과가 아직 없습니다.'
  };
}

function selectedBulkQueryRows() {
  const byUri = new Map(
    (Array.isArray(state.docSources) ? state.docSources : []).map((row) => [String(row?.source_uri || ''), row])
  );
  return (Array.isArray(state.bulkQuerySelectedSources) ? state.bulkQuerySelectedSources : [])
    .map((uri) => byUri.get(String(uri || '').trim()))
    .filter(Boolean);
}

function renderBulkQuerySelectionPreviewList(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const limit = Number.isFinite(Number(options.limit)) ? Math.max(0, Number(options.limit)) : list.length;
  const removable = options.removable !== false;
  const disabledAttr = options.disabled ? 'disabled' : '';
  const emptyCopy = String(options.emptyCopy || '선택된 문서가 없습니다.').trim();
  const reorderable = options.reorderable !== false;
  const visibleRows = Number.isFinite(Number(options.limit)) ? list.slice(0, limit) : list;
  const hiddenCount = Math.max(0, list.length - visibleRows.length);

  if (!visibleRows.length) {
    return `<p class="empty-note">${esc(emptyCopy)}</p>`;
  }

  return `
    <div class="bulk-query-selection-preview-list">
      ${visibleRows
        .map((row) => {
          const sourceUri = String(row?.source_uri || '').trim();
          const title = String(row?.title || sourceUri).trim();
          const sub = bulkQuerySourceSubLabel(row);
          const meta = bulkQuerySourceMetaLabel(row, { includeTags: true, compact: true });
          const dragSource = String(state.bulkQueryDragSourceUri || '').trim();
          const dragOver = String(state.bulkQueryDragOverSourceUri || '').trim();
          const rowClasses = [
            'bulk-query-selection-preview-row',
            reorderable ? 'reorderable' : '',
            dragSource && dragSource === sourceUri ? 'dragging' : '',
            dragOver && dragOver === sourceUri && dragSource !== sourceUri ? 'drag-target' : ''
          ]
            .filter(Boolean)
            .join(' ');
          return `
            <article class="${rowClasses}" ${reorderable ? `draggable="true" data-bulk-reorder-source="${escAttr(sourceUri)}"` : ''}>
              <div class="bulk-query-selection-preview-main">
                <span class="bulk-query-selection-preview-kicker">${esc(docSourceTypeLabel(row?.source_type))}</span>
                <strong class="bulk-query-selection-preview-title">${esc(title)}</strong>
                ${sub ? `<span class="bulk-query-selection-preview-sub">${esc(sub)}</span>` : ''}
                ${meta ? `<span class="bulk-query-selection-preview-meta">${esc(meta)}</span>` : ''}
              </div>
              ${
                removable
                  ? `<button type="button" class="secondary slim-btn bulk-query-selection-preview-remove" data-bulk-remove-source="${escAttr(sourceUri)}" ${disabledAttr}>제외</button>`
                  : ''
              }
            </article>
          `;
        })
        .join('')}
      ${hiddenCount ? `<p class="bulk-query-selection-preview-more">+${esc(String(hiddenCount))}개 문서가 더 선택되어 있습니다.</p>` : ''}
    </div>
  `;
}

function renderBulkQuerySelectionPanel() {
  const host = document.getElementById('bulkQuerySelectionPanel');
  if (!host) return;
  const selectedRows = selectedBulkQueryRows();
  const selectedCount = selectedRows.length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const usingSelection = currentBulkQueryScopeUsesSelection();
  const busy = Boolean(activeBulkQueryJob());
  const disabledAttr = busy ? 'disabled' : '';
  const sourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;
  const stateTitle = usingSelection
    ? selectedCount
      ? `${sourceLayerLabel} ${formatNumber(selectedCount)}개 문서가 이 질의에 포함됩니다.`
      : `이 질의에 포함될 ${sourceLayerLabel} 문서를 먼저 선택하세요.`
    : `현재는 ${sourceLayerLabel} 전체 ${formatNumber(allDocCount)}개 문서를 사용합니다.`;
  const stateCopy = usingSelection
    ? '선택한 문서는 현재 순서 그대로 읽습니다. 필요한 경우 아래 목록을 드래그해서 읽는 순서를 바꿀 수 있습니다.'
    : selectedCount
      ? `선택 문서 모드로 돌아오면 저장된 ${formatNumber(selectedCount)}개 문서를 그대로 다시 씁니다.`
      : '선택 문서 모드로 전환하면 선택한 문서만 다시 읽도록 범위를 좁힐 수 있습니다.';
  const summaryText = usingSelection ? stateTitle : stateCopy;

  host.innerHTML = `
    <div class="bulk-query-selection-head">
      <div>
        <span class="workspace-runtime-label">질의 대상</span>
        <h3>질의 대상 문서</h3>
        <p class="bulk-query-selection-copy">${esc(summaryText)}</p>
      </div>
      <div class="toolbar wrap">
        <button type="button" data-bulk-open-picker="sources" ${disabledAttr}>문서 고르기</button>
        <button type="button" class="secondary" data-bulk-clear-selection="all" ${selectedCount ? '' : 'disabled'} ${disabledAttr}>선택 비우기</button>
      </div>
    </div>
    <div class="bulk-query-selection-toolbar ${usingSelection ? (selectedCount ? 'good' : 'warning') : 'neutral'}">
      <strong class="bulk-query-selection-toolbar-count">${esc(
        usingSelection ? `${formatNumber(selectedCount)}개 선택됨` : `${formatNumber(allDocCount)}개 문서 사용`
      )}</strong>
      <span class="pill subtle">${esc(`저장된 선택 ${formatNumber(selectedCount)}개`)}</span>
    </div>
    ${renderBulkQuerySelectionPreviewList(selectedRows, {
      limit: 4,
      removable: true,
      disabled: busy,
      reorderable: true,
      emptyCopy: '선택된 문서가 없습니다. `문서 고르기`를 눌러 범위를 지정하세요.'
    })}
  `;
}

function captureBulkQueryPickerScroll() {
  const modal = document.querySelector('.bulk-picker-modal-card');
  if (!modal) return null;
  const groupScroll = {};
  modal.querySelectorAll('.bulk-picker-group-list').forEach((list) => {
    const kind = String(list.dataset.bulkGroupKind || '').trim();
    if (kind) groupScroll[kind] = Number(list.scrollTop || 0);
  });
  return {
    modalBody: Number(modal.querySelector('.bulk-picker-modal-body')?.scrollTop || 0),
    docList: Number(modal.querySelector('.bulk-picker-doc-list')?.scrollTop || 0),
    selectedList: Number(modal.querySelector('.bulk-picker-selected-list')?.scrollTop || 0),
    groupScroll
  };
}

function restoreBulkQueryPickerScroll(snapshot) {
  if (!snapshot) return;
  const restore = () => {
    const modal = document.querySelector('.bulk-picker-modal-card');
    if (!modal) return;
    const restoreNode = (selector, value) => {
      const node = modal.querySelector(selector);
      if (node) restoreScrollablePosition(node, value);
    };
    restoreNode('.bulk-picker-modal-body', snapshot.modalBody);
    restoreNode('.bulk-picker-doc-list', snapshot.docList);
    restoreNode('.bulk-picker-selected-list', snapshot.selectedList);
    modal.querySelectorAll('.bulk-picker-group-list').forEach((list) => {
      const kind = String(list.dataset.bulkGroupKind || '').trim();
      if (kind && Object.prototype.hasOwnProperty.call(snapshot.groupScroll || {}, kind)) {
        restoreScrollablePosition(list, snapshot.groupScroll[kind]);
      }
    });
  };
  window.requestAnimationFrame(() => {
    restore();
    window.requestAnimationFrame(restore);
  });
}

function renderBulkQueryPickerModal(options = {}) {
  const host = document.getElementById('bulkQueryModalHost');
  if (!host) return;
  if (!state.bulkQueryPickerOpen) {
    host.innerHTML = '';
    return;
  }
  const scrollSnapshot = options.preserveScroll === false ? null : captureBulkQueryPickerScroll();
  const docs = filteredBulkQueryDocSources();
  const selectedSet = selectedBulkQuerySourceSet();
  const selectedRows = selectedBulkQueryRows();
  const selectedCount = selectedRows.length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const typeOptions = bulkQuerySourceTypeOptions();
  const tagOptions = bulkQueryTagOptions();
  const sourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;
  const visibleSourceUris = docs.map((row) => String(row?.source_uri || '').trim()).filter(Boolean);
  const visibleSelectedCount = visibleSourceUris.filter((sourceUri) => selectedSet.has(sourceUri)).length;

  host.innerHTML = `
    <div class="knowledge-modal-backdrop" data-bulk-picker-close="backdrop">
      <section class="knowledge-modal-card bulk-picker-modal-card" role="dialog" aria-modal="true" aria-label="KB 생성 문서 선택">
        <div class="panel-head knowledge-editor-head">
          <div>
            <p class="eyebrow">문서 선택</p>
            <h2>KB 생성 대상 문서 선택</h2>
            <p class="panel-copy knowledge-editor-copy">${esc(`${sourceLayerLabel} ${formatNumber(allDocCount)}개 중 검색 결과 ${formatNumber(docs.length)}개 · 현재 선택 ${formatNumber(selectedCount)}개`)}</p>
          </div>
          <button type="button" class="secondary slim-btn" data-bulk-picker-close="button">닫기</button>
        </div>
        <div class="knowledge-modal-body bulk-picker-modal-body">
          <div class="bulk-picker-command-bar">
            <label class="field bulk-picker-search-field">
              <span>문서 검색</span>
              <input id="bulkQuerySourceSearch" placeholder="제목, 경로, 요약, 태그 검색" value="${escAttr(state.bulkQuerySourceSearch)}" />
            </label>
            <div class="field-grid two bulk-picker-filter-grid">
              <label class="field compact-field">
                <span>출처 유형</span>
                <select id="bulkQuerySourceTypeFilter">
                  <option value="all">전체 유형</option>
                  ${typeOptions
                    .map((value) => `<option value="${escAttr(value)}" ${value === state.bulkQuerySourceTypeFilter ? 'selected' : ''}>${esc(docSourceTypeLabel(value))}</option>`)
                    .join('')}
                </select>
              </label>
              <label class="field compact-field">
                <span>태그</span>
                <select id="bulkQueryTagFilter">
                  <option value="all">전체 태그</option>
                  ${tagOptions
                    .map((value) => `<option value="${escAttr(value)}" ${value === state.bulkQueryTagFilter ? 'selected' : ''}>${esc(value)}</option>`)
                    .join('')}
                </select>
              </label>
            </div>
            <div class="toolbar wrap bulk-picker-command-actions">
              <button type="button" data-bulk-select-all="visible" ${visibleSourceUris.length ? '' : 'disabled'}>표시 문서 추가</button>
              <button type="button" class="secondary" data-bulk-clear-visible="visible" ${visibleSelectedCount ? '' : 'disabled'}>표시 문서 제외</button>
            </div>
          </div>
          <div class="bulk-picker-layout">
            <section class="bulk-picker-browser-pane">
              <section class="bulk-picker-quick-panel">
                <div class="bulk-picker-pane-head compact">
                  <div>
                    <span class="workspace-runtime-label">빠른 선택</span>
                    <h3>폴더 / 태그 묶음</h3>
                  </div>
                  <span class="pill subtle">${esc(`${formatNumber(visibleSelectedCount)} / ${formatNumber(docs.length)}개 선택`)}</span>
                </div>
                <div class="bulk-picker-group-grid">
                  <section class="bulk-picker-quick-section">
                    <div class="bulk-picker-group-card-head">
                      <strong>폴더</strong>
                      <span>${esc(`${formatNumber(bulkQuerySourceGroups('folder', docs, selectedSet).length)}개`)}</span>
                    </div>
                    ${renderBulkQueryGroupList('folder', docs, selectedSet, { limit: 80 })}
                  </section>
                  <section class="bulk-picker-quick-section">
                    <div class="bulk-picker-group-card-head">
                      <strong>태그</strong>
                      <span>${esc(`${formatNumber(bulkQuerySourceGroups('tag', docs, selectedSet).length)}개`)}</span>
                    </div>
                    ${renderBulkQueryGroupList('tag', docs, selectedSet, { limit: 60 })}
                  </section>
                </div>
              </section>
              <section class="bulk-picker-doc-pane">
                <div class="bulk-picker-pane-head">
                  <div>
                    <span class="workspace-runtime-label">선택 가능한 문서</span>
                    <h3>문서 목록</h3>
                    <p class="panel-copy">${esc(`검색 결과 ${formatNumber(docs.length)}개 · 이 화면에서 선택됨 ${formatNumber(visibleSelectedCount)}개`)}</p>
                  </div>
                </div>
                <div class="bulk-picker-doc-list" role="list">
                  ${renderBulkPickerDocRows(docs, selectedSet)}
                </div>
              </section>
            </section>
            <aside class="bulk-picker-selected-pane ${selectedCount ? '' : 'empty'}">
              <div class="bulk-picker-pane-head">
                <div>
                  <span class="workspace-runtime-label">현재 선택</span>
                  <h3>${esc(selectedCount ? `${formatNumber(selectedCount)}개 선택됨` : '선택 없음')}</h3>
                  <p class="panel-copy">${esc(selectedCount ? '드래그해서 읽는 순서를 조정할 수 있습니다.' : '왼쪽 목록에서 필요한 문서를 선택하세요.')}</p>
                </div>
              </div>
              <div class="toolbar wrap bulk-picker-selected-actions">
                <button type="button" class="secondary slim-btn" data-bulk-clear-selection="all" ${selectedCount ? '' : 'disabled'}>선택 비우기</button>
                <button type="button" data-bulk-picker-close="done">완료</button>
              </div>
              <div class="bulk-picker-selected-list">
                ${renderBulkQuerySelectionPreviewList(selectedRows, {
                  limit: 120,
                  removable: true,
                  reorderable: true,
                  emptyCopy: '아직 선택된 문서가 없습니다.'
                })}
              </div>
            </aside>
          </div>
        </div>
      </section>
    </div>
  `;
  restoreBulkQueryPickerScroll(scrollSnapshot);
}

function bulkQueryResultMarkdown(result) {
  return String(result?.formatted?.markdown || '').trim();
}

function bulkQueryResultJson(result) {
  const value = String(result?.formatted?.json || '').trim();
  if (value) return value;
  if (result && typeof result === 'object') {
    try {
      return JSON.stringify(result, null, 2);
    } catch {
      return '';
    }
  }
  return '';
}

function renderBulkQueryStageSummaryFromState() {
  const selectionCount = selectedBulkQueryRows().length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const bulkResult = state.activeBulkQueryResult && typeof state.activeBulkQueryResult === 'object' ? state.activeBulkQueryResult : null;
  const recentResults = Array.isArray(state.bulkQueryResults) ? state.bulkQueryResults : [];
  const sourceLayerLabel = bulkSourceLayerMeta(state.bulkQuerySourceLayer).label;

  renderBulkQueryStageSummary({
    tabLabel: 'KB 생성',
    selectionLabel: currentBulkQueryScopeUsesSelection()
      ? `${sourceLayerLabel} ${formatNumber(selectionCount)}개 선택`
      : `${sourceLayerLabel} 전체 ${formatNumber(allDocCount)}개`,
    hasSelection: state.bulkQueryScope === 'all_sources' ? allDocCount > 0 : selectionCount > 0,
    resultLabel: bulkResult ? `근거 ${formatNumber(bulkResult?.stats?.evidence_count || bulkResult?.stats?.accepted_rows || 0)}개` : `최근 실행 ${formatNumber(recentResults.length)}건`,
    jobLabel: formatNumber(activeJobCount()),
    jobCount: activeJobCount()
  });
}

const WIKI_TAB_DEFS = [
  { id: 'wiki', label: 'Wiki' },
  { id: 'raw', label: 'Sources' }
];
const WIKI_TABS = new Set(WIKI_TAB_DEFS.map((tab) => tab.id));
const WIKI_DEFAULT_CATEGORIES = Object.freeze(['concept', 'guide', 'reference', 'decision', 'research', 'query', 'uncategorized']);

function wikiStatCount(key, value) {
  const rows = Array.isArray(state.wikiStats?.[key]) ? state.wikiStats[key] : [];
  const found = rows.find((row) => String(row.layer || row.type || row.status || '') === String(value));
  return Number(found?.count || 0);
}

function wikiDocs() {
  return Array.isArray(state.wikiDocs) ? state.wikiDocs : [];
}

function wikiFolders(layer = '') {
  const rows = Array.isArray(state.wikiFolders) ? state.wikiFolders : [];
  const layerValue = String(layer || '').trim();
  return layerValue ? rows.filter((row) => row.layer === layerValue) : rows;
}

function wikiDocToBulkSource(row) {
  const path = String(row?.path || '').trim();
  const body = String(row?.body_markdown || row?.bodyMarkdown || row?.body_text || '').trim();
  return {
    source_uri: path ? `wiki:${path}` : '',
    wiki_path: path,
    layer: String(row?.layer || ''),
    source_type: String(row?.layer || '') === 'raw' ? 'raw_source' : 'wiki_page',
    title: String(row?.title || path || '').trim(),
    preview_text: String(row?.summary || body).replace(/\s+/g, ' ').trim().slice(0, 420),
    content: body,
    body_markdown: body,
    tags: Array.isArray(row?.tags) ? row.tags : [],
    updated_at: String(row?.updated_at || '')
  };
}

function wikiSourcesForBulk(layerValue = state.bulkQuerySourceLayer) {
  const sourceLayer = normalizeBulkQuerySourceLayer(layerValue);
  return wikiDocs()
    .filter((row) => {
      const layer = String(row?.layer || '').trim();
      return (sourceLayer === 'all' ? layer === 'raw' || layer === 'wiki' : layer === sourceLayer) &&
        String(row?.status || 'active') === 'active' &&
        (layer === 'raw' || (!isGeneratedWikiPath(row?.path) && !isAdminWikiSystemPath(row?.path)));
    })
    .map(wikiDocToBulkSource)
    .filter((row) => row.source_uri && row.content)
    .sort((a, b) => (
      String(a.title || '').localeCompare(String(b.title || ''), 'ko') ||
      String(a.source_uri || '').localeCompare(String(b.source_uri || ''), 'ko')
    ));
}

function syncBulkQueryDocSources() {
  state.bulkQuerySourceLayer = normalizeBulkQuerySourceLayer(state.bulkQuerySourceLayer);
  state.docSources = wikiSourcesForBulk(state.bulkQuerySourceLayer);
  reconcileBulkQuerySelection();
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
  if (a.path === 'index.md') return -1;
  if (b.path === 'index.md') return 1;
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
    .filter((row) => row.layer === 'wiki' && row.path !== 'index.md' && !isAdminWikiSystemPath(row.path))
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
    .filter((row) => row.layer === 'wiki' && row.path !== 'index.md' && !isAdminWikiSystemPath(row.path))
    .filter((row) => wikiPageCategory(row) === category)
    .reduce((max, row) => Math.max(max, wikiSortOrder(row)), 0);
  return maxOrder + 10;
}

function wikiSortablePagesForCategory(categoryValue) {
  const category = String(categoryValue || '').trim() || 'uncategorized';
  return wikiDocs()
    .filter((row) => row.layer === 'wiki' && row.path !== 'index.md' && !isAdminWikiSystemPath(row.path))
    .filter((row) => wikiPageCategory(row) === category)
    .sort(compareWikiSidebarRows);
}

function filteredWikiRawDocs() {
  return wikiDocs()
    .filter((row) => row.layer === 'raw')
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
  const rows = wikiDocs()
    .filter((row) => !isAdminWikiSystemPath(row.path))
    .filter((row) => row.layer === 'wiki' || row.path === 'index.md')
    .filter((row) => {
      if (!query) return true;
      if (searchScope === 'title') return String(row.title || '').toLowerCase().includes(query);
      if (searchScope === 'tag') return Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '').toLowerCase().includes(query));
      return wikiSearchMatches(row, query);
    })
    .filter((row) => categoryFilter === 'all' || (row.path !== 'index.md' && wikiPageCategory(row) === categoryFilter))
    .filter((row) => !tagFilter || (Array.isArray(row.tags) && row.tags.some((tag) => String(tag || '') === tagFilter)))
    .filter((row) => {
      if (sourceFilter === 'linked') return Number(row.source_link_count || row.linked_raw_paths?.length || 0) > 0;
      if (sourceFilter === 'unlinked') return row.path !== 'index.md' && Number(row.source_link_count || row.linked_raw_paths?.length || 0) === 0;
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
  if (doc.layer === 'raw') return true;
  if (doc.layer === 'wiki') return true;
  if (doc.path === 'schema.md') return true;
  return false;
}

function canDeleteWikiDoc(doc) {
  if (!doc) return false;
  return !isGeneratedWikiPath(doc.path) && doc.path !== 'schema.md';
}

function clearWikiEditorMode() {
  state.wikiEditorMode = 'view';
  state.wikiEditingPath = '';
  state.wikiCreateDraft = null;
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

function firstWikiDocForTab(tab) {
  if (tab === 'raw') return filteredWikiRawDocs()[0] || null;
  if (tab === 'wiki') return filteredWikiPages()[0] || wikiDocByPath('index.md');
  return null;
}

function selectedWikiDocForTab(tab = state.knowledgeTab) {
  const selected = wikiDocByPath(state.wikiSelectedPath);
  if (selected) {
    if (tab === 'raw' && filteredWikiRawDocs().some((row) => row.path === selected.path)) return selected;
    if (tab === 'wiki' && filteredWikiPages().some((row) => row.path === selected.path)) return selected;
  }
  const fallback = firstWikiDocForTab(tab);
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
  const title = wikiSourceDisplayTitle(raw) || String(raw?.title || 'Source Wiki').trim() || 'Source Wiki';
  const slug = slugifyClient(title || raw?.path || 'source');
  const rawPath = String(raw?.path || '').trim();
  const body = String(raw?.body_markdown || raw?.bodyMarkdown || '').trim();
  return {
    layer: 'wiki',
    type: 'source_summary',
    category: 'source_summary',
    sort_order: nextWikiSortOrderForCategory('source_summary'),
    path: `wiki/sources/${slug}.md`,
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

function wikiDocBadges(row) {
  if (row?.layer === 'raw') {
    const count = Number(row?.wiki_link_count || 0);
    return count > 0
      ? [{ label: count === 1 ? 'Wiki 추가됨' : `${count}개 Wiki`, tone: 'good' }]
      : [];
  }
  const badges = [];
  if (row?.layer === 'wiki' && row.path !== 'index.md') badges.push({ label: wikiPageCategory(row), tone: '' });
  if (row?.layer === 'wiki' && Number(row?.source_link_count || row?.linked_raw_paths?.length || 0) > 0) {
    badges.push({ label: 'Source', tone: 'good' });
  }
  if (row?.status && row.status !== 'active') badges.push({ label: row.status, tone: 'warning' });
  if (row?.vector_status && row.vector_status !== 'synced') badges.push({ label: row.vector_status, tone: 'warning' });
  if (row?.immutable) badges.push({ label: 'immutable', tone: 'good' });
  if (row?.source_revision) badges.push({ label: `rev ${row.source_revision}`, tone: '' });
  return badges;
}

function wikiDocMeta(row) {
  if (row?.layer === 'raw') return '';
  return [
    row?.type || row?.layer || '',
    row?.layer === 'wiki' && row.path !== 'index.md' ? `order ${wikiSortOrder(row)}` : '',
    safeDateLabel(row?.updated_at),
    Array.isArray(row?.tags) && row.tags.length ? `#${row.tags.join(' #')}` : ''
  ].filter(Boolean).join(' · ');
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
  const title = String(row?.title || '').trim();
  if (!title) return false;
  const titleLeaf = wikiPathLeaf(title);
  if (WIKI_SOURCE_FILE_EXTENSION_RE.test(titleLeaf)) return true;
  const titleComparable = wikiSourceTitleComparable(title);
  const sourceComparable = wikiSourceTitleComparable(row?.source_uri || row?.path || '');
  return Boolean(titleComparable && sourceComparable && titleComparable === sourceComparable);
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

function wikiSourceListTitle(row) {
  return String(row?.title || '').trim() || wikiSourceDisplayTitle(row);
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

function renderWikiDocList(rows, emptyCopy, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return `<p class="empty-note">${esc(emptyCopy || '표시할 항목이 없습니다.')}</p>`;
  return list
    .map((row) => {
      const raw = row.layer === 'raw';
      const linkedWikiPaths = raw && Array.isArray(row.linked_wiki_paths) ? row.linked_wiki_paths.filter(Boolean) : [];
      const linkedWikiTitle = linkedWikiPaths.length
        ? linkedWikiPaths
            .slice(0, 2)
            .map((wikiPath) => wikiDocByPath(wikiPath)?.title || wikiPath)
            .join(', ')
        : '';
      const canReorder = Boolean(options.reorderable) && row.layer === 'wiki' && row.path !== 'index.md' && !isAdminWikiSystemPath(row.path);
      const actionsHtml = canReorder
        ? `<button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escAttr(row.path || '')}" data-wiki-reorder-dir="-1">위</button>
           <button type="button" class="secondary slim-btn" data-wiki-reorder-doc="${escAttr(row.path || '')}" data-wiki-reorder-dir="1">아래</button>`
        : '';
      return renderKnowledgeRecordRow({
        active: String(row.path || '') === String(state.wikiSelectedPath || ''),
        targetAttrName: 'data-wiki-select-doc',
        targetAttrValue: row.path,
        kicker: raw ? '' : String(row.type || 'wiki').toUpperCase(),
        title: raw ? wikiSourceListTitle(row) : row.title || row.path,
        sub: raw ? linkedWikiTitle ? `Wiki: ${linkedWikiTitle}${linkedWikiPaths.length > 2 ? ` 외 ${linkedWikiPaths.length - 2}` : ''}` : '' : row.path,
        meta: raw ? '' : wikiDocMeta(row),
        preview: wikiMarkdownPreview(row),
        badges: wikiDocBadges(row),
        indicatorTone: row.status === 'stale' ? 'warning' : '',
        actionsHtml
      });
    })
    .join('');
}

function wikiTreePathParts(row) {
  const pathValue = String(row?.path || '').trim();
  if (!pathValue || pathValue === 'index.md') return ['wiki', 'index'];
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

function wikiTreeNodeExpanded(parts) {
  const key = wikiTreeNodeKey(parts);
  return !state.wikiTreeCollapsedPaths || state.wikiTreeCollapsedPaths[key] !== true;
}

function wikiFolderChildDocCount(folderPath) {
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

function wikiTreePageCount(node) {
  if (!node) return 0;
  const key = wikiTreeNodeKey(node.parts);
  if (key) return wikiFolderChildDocCount(key);
  let count = Array.isArray(node.pages) ? node.pages.length : 0;
  for (const child of node.children.values()) {
    count += wikiTreePageCount(child);
  }
  return count;
}

function compareWikiTreePages(a, b) {
  if (a.path === 'index.md') return -1;
  if (b.path === 'index.md') return 1;
  const orderCompare = wikiSortOrder(a) - wikiSortOrder(b);
  if (orderCompare) return orderCompare;
  return String(a.title || a.path || '').localeCompare(String(b.title || b.path || ''), 'ko');
}

function wikiTreeDisplayPath(row) {
  const parts = wikiTreePathParts(row);
  if (row?.path === 'index.md') return 'Home';
  return parts.length > 1 ? parts.slice(0, -1).join(' / ') : wikiPageCategory(row);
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

function activeWikiFolderDraft(layer) {
  const draft = state.wikiFolderDraft && typeof state.wikiFolderDraft === 'object' ? state.wikiFolderDraft : null;
  if (!draft) return null;
  const layerValue = String(layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  return draft.layer === layerValue ? draft : null;
}

function wikiFolderDraftTargetPath(draft) {
  if (!draft) return '';
  const slug = slugifyClient(draft.name || 'folder', 'folder');
  const parent = String(draft.parentPath || draft.layer || 'wiki').replace(/\/+$/g, '') || draft.layer || 'wiki';
  return `${parent}/${slug}`;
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
  if (!doc || !doc.path || isGeneratedWikiPath(doc.path) || doc.path === 'schema.md') return '';
  const layer = doc.layer === 'raw' ? 'raw' : 'wiki';
  return `
    <select class="wiki-folder-move-select" data-wiki-move-doc-folder="${escAttr(doc.path)}" aria-label="폴더로 이동">
      ${renderWikiFolderOptions(layer, wikiDocFolderPath(doc))}
    </select>
  `;
}

function renderWikiTreeLeaf(row, depth) {
  const leafDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  const active = String(row.path || '') === String(state.wikiSelectedPath || '');
  const sourceCount = Number(row.source_link_count || row.linked_raw_paths?.length || 0);
  return `
    <button type="button" class="wiki-tree-row wiki-tree-page depth-${leafDepth} ${active ? 'active' : ''}" data-wiki-select-doc="${escAttr(row.path || '')}" role="treeitem" aria-selected="${active ? 'true' : 'false'}">
      <span class="wiki-tree-page-icon" aria-hidden="true">#</span>
      <span class="wiki-tree-page-copy">
        <strong>${esc(row.title || row.treeLeafName || row.path || '')}</strong>
        <span>${esc(wikiTreeDisplayPath(row))}</span>
      </span>
      ${sourceCount ? `<span class="wiki-tree-page-badge">${esc(String(sourceCount))}</span>` : ''}
    </button>
  `;
}

function renderWikiTreeNode(node, depth = 0) {
  if (!node) return '';
  const folderDepth = Math.max(0, Math.min(6, Number(depth || 0)));
  const expanded = wikiTreeNodeExpanded(node.parts);
  const childrenHtml = [...node.children.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    .map((child) => renderWikiTreeNode(child, folderDepth + 1))
    .join('');
  const pagesHtml = (node.pages || [])
    .sort(compareWikiTreePages)
    .map((row) => renderWikiTreeLeaf(row, folderDepth))
    .join('');
  if (node.name === 'root') return `${pagesHtml}${childrenHtml}`;
  const nodeKey = wikiTreeNodeKey(node.parts);
  const layer = node.parts[0] === 'raw' ? 'raw' : 'wiki';
  const rootFolder = nodeKey === 'raw' || nodeKey === 'wiki';
  const childDocCount = wikiTreePageCount(node);
  return `
    <section class="wiki-tree-folder depth-${folderDepth}" role="group">
      <button type="button" class="wiki-tree-folder-head" data-wiki-toggle-tree="${escAttr(nodeKey)}" aria-expanded="${expanded ? 'true' : 'false'}">
        <span class="wiki-tree-caret" aria-hidden="true">${expanded ? '▾' : '▸'}</span>
        <span class="wiki-tree-folder-name">${esc(node.name)}</span>
        <span class="wiki-tree-count">${esc(`${childDocCount}개`)}</span>
      </button>
      <span class="wiki-tree-folder-actions">
        <button type="button" class="slim-btn secondary" data-wiki-add-folder="${escAttr(nodeKey)}" data-wiki-folder-layer="${escAttr(layer)}">+</button>
        ${rootFolder || childDocCount > 0 ? '' : `
          <button type="button" class="slim-btn secondary" data-wiki-rename-folder="${escAttr(nodeKey)}" data-wiki-folder-layer="${escAttr(layer)}">이름</button>
          <button type="button" class="slim-btn danger" data-wiki-delete-folder="${escAttr(nodeKey)}" data-wiki-folder-layer="${escAttr(layer)}">삭제</button>
        `}
      </span>
      <div class="wiki-tree-children ${expanded ? '' : 'collapsed'}">
        ${pagesHtml}${childrenHtml}
      </div>
    </section>
  `;
}

function renderWikiStructureList(rows, options = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const layer = String(options.layer || 'wiki') === 'raw' ? 'raw' : 'wiki';
  if (!list.length && !wikiFolders(layer).length) return `<p class="empty-note">${layer === 'raw' ? 'source가 없습니다.' : 'wiki page가 없습니다.'}</p>`;
  return `
    <div class="wiki-tree-list" role="tree" aria-label="Wiki tree">
      ${renderWikiTreeNode(buildWikiTree(list, layer))}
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

function renderWikiStatsStrip() {
  const rawCount = wikiStatCount('byLayer', 'raw');
  const wikiCount = wikiStatCount('byLayer', 'wiki');
  return `
    <div class="summary-grid compact-summary">
      ${metricCardHtml('Sources', `${formatNumber(rawCount)}개`, 'raw', rawCount ? 'good' : 'warning')}
      ${metricCardHtml('Wiki', `${formatNumber(wikiCount)}개`, 'markdown', wikiCount ? 'good' : '')}
    </div>
  `;
}

function renderWikiRawToolbar() {
  return `
    <section class="knowledge-rail-panel knowledge-library-panel wiki-raw-composer">
      <div class="panel-head compact knowledge-section-head">
        <div>
          <p class="eyebrow">SOURCES</p>
          <h3>원본 관리</h3>
        </div>
        <div class="toolbar wrap">
          <button type="button" class="secondary" data-wiki-add-folder="raw" data-wiki-folder-layer="raw">폴더</button>
          <button type="button" data-wiki-new-raw="1">추가</button>
        </div>
      </div>
    </section>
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
          ${
            createMode
              ? raw
                ? '<button type="button" data-wiki-create-raw="1">원본 저장</button>'
                : ''
              : `<button type="button" data-wiki-save-doc="${escAttr(doc.path)}">저장</button>`
          }
          <button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>
          ${!createMode && canDeleteWikiDoc(doc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''}
        </div>
      </section>
    `;
  }
  if (raw) {
    const materializing = String(state.wikiMaterializingPath || '') === String(doc.path || '');
    const wikiLinkCount = Number(doc.wiki_link_count || 0);
    const linkedWikiPaths = Array.isArray(doc.linked_wiki_paths) ? doc.linked_wiki_paths.filter(Boolean) : [];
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
        <div class="toolbar wrap knowledge-action-buttons">
          ${wikiLinkCount > 0 ? `<span class="knowledge-record-flag good">${esc(wikiLinkCount === 1 ? 'Wiki 추가됨' : `${wikiLinkCount}개 Wiki`)}</span>` : ''}
          <button type="button" class="secondary" data-wiki-save-source-body="${escAttr(doc.path)}">원본 저장</button>
          <button type="button" data-wiki-materialize="${escAttr(doc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM 정리 중' : wikiLinkCount > 0 ? 'LLM으로 다시 정리' : 'LLM으로 정리'}</button>
          <button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(doc.path)}">${wikiLinkCount > 0 ? 'Wiki 업데이트' : 'Wiki로 직접 추가'}</button>
          ${renderWikiMoveControl(doc)}
          ${linkedWikiActions}
          <button type="button" class="secondary" data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>
          ${canDeleteWikiDoc(doc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''}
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
        ${canEditWikiDoc(doc) ? `<button type="button" data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>` : ''}
        ${renderWikiMoveControl(doc)}
        ${canDeleteWikiDoc(doc) ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''}
      </div>
    </section>
  `;
}

function renderWikiDocBody(doc, options = {}) {
  const editable = Boolean(options.editable);
  const raw = doc?.layer === 'raw';
  const label = raw ? '원본 본문' : 'Markdown 본문';
  if (editable) {
    return `
      <label class="field knowledge-body-field knowledge-flex-field">
        <span>${esc(label)}</span>
        <textarea id="wikiDetailBody">${esc(doc?.body_markdown || '')}</textarea>
      </label>
    `;
  }
  if (raw) {
    return `
      <label class="field knowledge-body-field knowledge-flex-field wiki-raw-editor-section">
        <span>${esc(label)}</span>
        <textarea data-wiki-source-body="${escAttr(doc?.path || '')}" spellcheck="false">${esc(doc?.body_markdown || '')}</textarea>
      </label>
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
  root.querySelectorAll('[data-wiki-markdown-doc]').forEach((host) => {
    window.ChatMarkdownViewer.unmountMarkdown(host);
  });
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
}

function setKnowledgeDetailHtml(detail, html) {
  if (!detail) return;
  unmountWikiMarkdownHosts(detail);
  detail.innerHTML = html;
  renderWikiMarkdownHosts(detail);
}

function renderMaterializedDocEditor(materialized, options = {}) {
  const materializing = Boolean(options.materializing);
  if (materializing) {
    const streamText = String(options.streamText || '');
    const reasoningText = String(options.reasoningText || '');
    const hasStreamText = Boolean(streamText.trim());
    const hasReasoningText = Boolean(reasoningText.trim());
    return `
      <section class="wiki-materialize-pane is-streaming" aria-live="polite">
        ${hasReasoningText ? `
          <details class="message-think-details wiki-materialize-think-details" open>
            <summary class="message-think-summary">
              <span class="message-think-title">Thinking</span>
              <span class="message-think-summary-spacer"></span>
              <span class="message-think-state">streaming</span>
            </summary>
            <div class="message-think-body wiki-materialize-thinking-body">
              <pre>${esc(reasoningText)}</pre>
            </div>
          </details>
        ` : ''}
        ${hasStreamText ? `
          <section class="knowledge-markdown-section wiki-materialize-markdown-section" aria-label="Streaming Wiki draft">
            <div class="knowledge-markdown-head">
              <span>Live draft</span>
              <span class="pill subtle">Markdown</span>
            </div>
            <textarea class="wiki-materialize-body-editor wiki-materialize-stream-editor" readonly spellcheck="false">${esc(streamText)}</textarea>
          </section>
        ` : ''}
        <div class="knowledge-analysis-head">
          <div>
            <p class="eyebrow">LLM 정리</p>
            <h3>정리 중</h3>
          </div>
          <span class="pill warning">실행 중</span>
        </div>
        <p class="panel-copy knowledge-analysis-copy">완료되면 이 영역에 편집 가능한 초안이 표시됩니다.</p>
      </section>
    `;
  }
  if (!materialized?.document) {
    return `
      <section class="wiki-materialize-pane muted">
        <div class="knowledge-analysis-head">
          <div>
            <p class="eyebrow">LLM 정리</p>
            <h3>초안 없음</h3>
          </div>
        </div>
        <p class="panel-copy knowledge-analysis-copy">LLM으로 정리를 실행하면 초안이 여기에 표시됩니다.</p>
      </section>
    `;
  }
  const doc = materialized.document || {};
  const draftTitle = String(doc.title || '').trim() || 'Wiki 초안';
  return `
    <section class="wiki-materialize-pane" data-wiki-materialized-doc="${escAttr(doc.sourcePath || '')}">
      <div class="knowledge-analysis-head">
        <div>
          <p class="eyebrow">LLM 정리본</p>
          <h3>${esc(draftTitle)}</h3>
        </div>
      </div>
      <section class="wiki-materialize-change">
        <div class="field-grid two">
          <label class="field">
            <span>Wiki Path</span>
            <input class="wiki-materialize-target" value="${escAttr(doc.targetPath || '')}" placeholder="wiki/sources/topic.md" />
          </label>
          <label class="field">
            <span>제목</span>
            <input class="wiki-materialize-title" value="${escAttr(doc.title || '')}" />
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
      <div>
        <p class="eyebrow">RAW SOURCE</p>
        <h2>${esc(title)}</h2>
        ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
      </div>
      <div class="toolbar wrap wiki-source-read-meta">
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

function renderWikiReadDetail(doc) {
  const sourceLinks = wikiDocSourceLinks(doc);
  const categoryValue = wikiPageCategory(doc);
  const canEdit = canEditWikiDoc(doc);
  const canDelete = canDeleteWikiDoc(doc);
  return `
    <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card wiki-page-detail-card">
      <div class="wiki-page-detail-layout">
        <main class="wiki-page-main">
          <div class="wiki-page-topbar">
            ${renderKnowledgeMobileBackButton()}
            <nav class="wiki-breadcrumb" aria-label="Wiki breadcrumb">
              <span>Wiki</span>
              <span>${esc(categoryValue)}</span>
              <strong>${esc(doc.title || doc.path || '')}</strong>
            </nav>
          </div>
          <header class="wiki-page-header">
            <div>
              <p class="eyebrow">WIKI PAGE</p>
              <h2>${esc(doc.title || doc.path || '')}</h2>
              ${doc.summary ? `<p class="panel-copy">${esc(doc.summary)}</p>` : ''}
            </div>
            <div class="toolbar wrap wiki-page-header-badges">
              <span class="pill subtle">${esc(categoryValue)}</span>
              ${sourceLinks.length ? `<span class="pill good">Source ${esc(String(sourceLinks.length))}</span>` : ''}
              <span class="pill subtle">${esc(safeDateLabel(doc.updated_at))}</span>
            </div>
          </header>
          <div class="toolbar wrap wiki-page-actions">
            ${canEdit ? `<button type="button" data-wiki-edit-doc="${escAttr(doc.path)}">수정</button>` : ''}
            ${renderWikiMoveControl(doc)}
            ${sourceLinks.length === 1 ? `<button type="button" class="secondary" data-wiki-open-source="${escAttr(sourceLinks[0].raw_path)}">Source 보기</button>` : ''}
            ${sourceLinks.length > 1 ? `<button type="button" class="secondary" data-wiki-open-source="${escAttr(sourceLinks[0].raw_path)}">첫 Source 보기</button>` : ''}
            ${canDelete ? `<button type="button" class="danger" data-wiki-delete-doc="${escAttr(doc.path)}">삭제</button>` : ''}
          </div>
          <section class="knowledge-markdown-section wiki-page-markdown-section" aria-label="Wiki 본문">
            <div class="knowledge-markdown-head">
              <span>본문</span>
              <span class="pill subtle">Markdown</span>
            </div>
            <div class="wiki-markdown-render-host" data-wiki-markdown-doc="${escAttr(doc.path || '')}"></div>
          </section>
          ${renderWikiDocContextPanel(doc)}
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
      </div>
    `;
  }
  const createDraft = createMode && !rawCreateMode && state.wikiCreateDraft && typeof state.wikiCreateDraft === 'object'
    ? state.wikiCreateDraft
    : null;
  const currentDoc = doc || createDraft || {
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
  const editable = Boolean(options.editable);
  const raw = currentDoc.layer === 'raw';
  if (!raw && !editable && !createMode) {
    return renderWikiReadDetail(currentDoc);
  }
  const canMovePath = editable && currentDoc.layer === 'wiki' && !isGeneratedWikiPath(currentDoc.path) && !isAdminWikiSystemPath(currentDoc.path);
  const canEditPath = createMode || canMovePath;
  const categoryValue = wikiPageCategory(currentDoc);
  const currentPath = String(currentDoc.path || '').trim();
  const materializing = raw && !createMode && Boolean(currentPath) && String(state.wikiMaterializingPath || '') === currentPath;
  const materializedDoc = raw && !createMode ? activeMaterializedDocForRaw(currentDoc.path) : null;
  const materializeStream = materializing ? activeMaterializeStreamForRaw(currentPath) : null;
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
              ${renderWikiFolderOptions('raw', 'raw')}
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
    ${renderWikiDocBody(currentDoc, { editable })}
  `;
  const sourceSplit = raw && !createMode && (materializing || materializedDoc);
  const rawReadMode = raw && !editable && !createMode;
  const bodyContentHtml = sourceSplit
    ? `
      <div class="wiki-source-split-editor">
        <section class="wiki-source-editor-pane">
          <div class="knowledge-analysis-head">
            <div>
              <p class="eyebrow">원본 Markdown</p>
              <h3>${esc(wikiSourceDisplayTitle(currentDoc))}</h3>
            </div>
          </div>
          ${fieldsHtml}
        </section>
        ${renderMaterializedDocEditor(materializedDoc, {
          materializing,
          streamText: materializeStream?.content || '',
          reasoningText: materializeStream?.reasoning || ''
        })}
      </div>
    `
    : `${rawReadMode ? renderWikiSourceReadHeader(currentDoc) : ''}${fieldsHtml}${createMode || raw ? '' : renderWikiDocRelations(currentDoc)}`;
  const detailBodyHtml = rawReadMode && !sourceSplit
    ? `<div class="wiki-source-body-content">${bodyContentHtml}</div>`
    : bodyContentHtml;
  return `
    <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card ${rawReadMode ? 'wiki-raw-detail-card' : ''}">
      <div class="knowledge-detail-frame">
        <div class="knowledge-detail-scroll">
          <div class="knowledge-detail-topbar">
            ${renderKnowledgeMobileBackButton()}
            ${raw ? '' : `<span class="pill subtle">${esc(currentDoc.type || 'wiki')}</span>`}
            ${raw ? '' : `<span class="pill subtle">${esc(createMode ? 'new page' : currentDoc.path || '')}</span>`}
          </div>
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
              <span class="knowledge-meta-pill">${esc(currentDoc.layer || '-')}</span>
              <span class="knowledge-meta-pill">${esc(currentDoc.type || '-')}</span>
              <span class="knowledge-meta-pill">${esc(categoryValue)}</span>
              <span class="knowledge-meta-pill">${esc(`order ${wikiSortOrder(currentDoc)}`)}</span>
              <span class="knowledge-meta-pill">${esc(`revision ${currentDoc.revision || currentDoc.source_revision || 1}`)}</span>
              <span class="knowledge-meta-pill">${esc(createMode ? 'new' : safeDateLabel(currentDoc.updated_at))}</span>
            </div>
          `}
          ${renderWikiDocActionStrip(currentDoc, { editable, createMode })}
          ${detailBodyHtml}
        </div>
        ${rawReadMode ? '' : `<div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions">
          ${
            createMode
              ? raw
                ? '<button type="button" data-wiki-create-raw="1">원본 저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
                : '<button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>'
              : editable
                ? `<button type="button" data-wiki-save-doc="${escAttr(currentDoc.path)}">저장</button><button type="button" class="secondary" data-wiki-cancel-edit="1">취소</button>`
                : canEditWikiDoc(currentDoc)
                  ? `<button type="button" data-wiki-edit-doc="${escAttr(currentDoc.path)}">수정</button>`
                  : ''
          }
          ${!createMode && raw && !editable ? `<button type="button" data-wiki-materialize="${escAttr(currentDoc.path)}" ${materializing ? 'disabled' : ''}>${materializing ? 'LLM 정리 중' : 'LLM으로 정리'}</button><button type="button" class="secondary" data-wiki-direct-page-from-source="${escAttr(currentDoc.path)}">Wiki로 직접 추가</button>` : ''}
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
  if (pathText === 'index.md') return 'index';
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

function knowledgeAnalysisSourceLayerForTab(tab = state.knowledgeTab) {
  return String(tab || '') === 'wiki' ? 'wiki' : 'raw';
}

function knowledgeAnalysisTabForLayer(layer = 'raw') {
  return String(layer || '') === 'wiki' ? 'wiki' : 'raw';
}

function knowledgeAnalysisLayerLabel(layer = 'raw') {
  return String(layer || '') === 'wiki' ? 'Wiki' : 'Raw';
}

function knowledgeAnalysisSourceUri(doc) {
  const pathValue = String(doc?.path || '').trim();
  return pathValue ? `wiki:${pathValue}` : '';
}

function isKnowledgeAnalysisEligibleDoc(doc, layer = '') {
  if (!doc || String(doc.status || 'active') !== 'active') return false;
  const layerValue = String(layer || doc.layer || '').trim();
  const body = String(doc.body_markdown || doc.bodyMarkdown || doc.body_text || '').trim();
  if (!body) return false;
  if (layerValue === 'raw') return doc.layer === 'raw';
  if (layerValue === 'wiki') {
    return doc.layer === 'wiki' && !isGeneratedWikiPath(doc.path) && !isAdminWikiSystemPath(doc.path);
  }
  return false;
}

function knowledgeAnalysisVisibleRows(layer = knowledgeAnalysisSourceLayerForTab()) {
  const layerValue = String(layer || 'raw');
  return layerValue === 'wiki' ? filteredWikiPages() : filteredWikiRawDocs();
}

function knowledgeAnalysisEligibleRows(layer = knowledgeAnalysisSourceLayerForTab(), rows = null) {
  const layerValue = String(layer || 'raw');
  const sourceRows = Array.isArray(rows) ? rows : wikiDocs().filter((row) => row.layer === layerValue);
  return sourceRows.filter((row) => isKnowledgeAnalysisEligibleDoc(row, layerValue));
}

function knowledgeAnalysisJobsForLayer(layer = 'raw') {
  const layerValue = String(layer || 'raw');
  return analysisJobs().filter((job) => String(job?.payload?.sourceLayer || 'raw') === layerValue);
}

function currentKnowledgeAnalysisJobForLayer(layer = knowledgeAnalysisSourceLayerForTab()) {
  const active = activeAnalysisJob();
  if (active) return active;
  return knowledgeAnalysisJobsForLayer(layer).find((job) => String(job.status || '') === 'completed') || null;
}

function analysisWikiResultPath(jobId, kind = 'summary') {
  const id = String(jobId || '').trim();
  if (!id) return '';
  return kind === 'duplicates'
    ? `wiki/analysis/${id}-duplicates.md`
    : `wiki/analysis/${id}-summary.md`;
}

function renderKnowledgeAnalysisStatusHtml(layer = knowledgeAnalysisSourceLayerForTab()) {
  const job = currentKnowledgeAnalysisJobForLayer(layer);
  if (!job) {
    return '<div class="knowledge-analysis-status muted">아직 실행한 지식 정리 작업이 없습니다.</div>';
  }
  const status = String(job.status || 'queued');
  const phase = String(job.phase || '').trim();
  const progressText = formatJobProgress(job.progress);
  const statsText = summarizeJobStats(job.stats || job.result?.stats);
  const currentSource = String(job.meta?.current_source_uri || job.meta?.last_trace?.source_uri || '').trim();
  const active = !TERMINAL_JOB_STATUSES.has(status);
  const jobLayer = String(job?.payload?.sourceLayer || 'raw');
  const resultJobId = String(job.result?.job_id || job.job_id || '').trim();
  const summaryPath = analysisWikiResultPath(resultJobId, 'summary');
  const duplicatesPath = analysisWikiResultPath(resultJobId, 'duplicates');
  return `
    <div class="knowledge-analysis-status ${escAttr(jobTone(status))}">
      <div class="knowledge-analysis-status-head">
        <span class="pill ${escAttr(jobTone(status))}">${esc(status)}</span>
        <span>${esc(knowledgeAnalysisLayerLabel(jobLayer))}</span>
        ${phase ? `<span>${esc(phase)}</span>` : ''}
      </div>
      ${progressText ? `<div class="job-meta">${esc(progressText)}</div>` : ''}
      ${statsText ? `<div class="job-meta">${esc(statsText)}</div>` : ''}
      ${currentSource ? `<div class="job-meta">${esc(`current=${currentSource}`)}</div>` : ''}
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
      ${
        status === 'completed' && resultJobId
          ? `<div class="toolbar wrap knowledge-analysis-result-actions">
              <button type="button" class="secondary" data-wiki-select-doc="${escAttr(summaryPath)}">요약 열기</button>
              <button type="button" class="secondary" data-wiki-select-doc="${escAttr(duplicatesPath)}">중복 리포트</button>
            </div>`
          : ''
      }
      ${active ? `<div class="toolbar wrap"><button type="button" class="danger slim-btn" data-job-cancel="${escAttr(job.job_id)}">취소</button></div>` : ''}
    </div>
  `;
}

function renderKnowledgeAnalysisActionsHtml(layer = knowledgeAnalysisSourceLayerForTab(), visibleRows = null, selected = null) {
  const layerValue = String(layer || 'raw');
  const active = Boolean(activeAnalysisJob());
  const visibleEligible = knowledgeAnalysisEligibleRows(layerValue, visibleRows);
  const totalEligible = knowledgeAnalysisEligibleRows(layerValue);
  const selectedDoc = selected || selectedWikiDocForTab(knowledgeAnalysisTabForLayer(layerValue));
  const selectedEligible = isKnowledgeAnalysisEligibleDoc(selectedDoc, layerValue);
  return `
    <div class="toolbar wrap knowledge-analysis-actions">
      <button type="button" data-knowledge-analysis-run="current" data-analysis-layer="${escAttr(layerValue)}" ${active || !selectedEligible ? 'disabled' : ''}>현재 문서</button>
      <button type="button" class="secondary" data-knowledge-analysis-run="visible" data-analysis-layer="${escAttr(layerValue)}" ${active || visibleEligible.length === 0 ? 'disabled' : ''}>보이는 목록 ${esc(formatNumber(visibleEligible.length))}</button>
      <button type="button" class="secondary" data-knowledge-analysis-run="all" data-analysis-layer="${escAttr(layerValue)}" ${active || totalEligible.length === 0 ? 'disabled' : ''}>전체 ${esc(formatNumber(totalEligible.length))}</button>
    </div>
  `;
}

function renderKnowledgeAnalysisPanel(layer, visibleRows, selected) {
  const layerValue = String(layer || 'raw');
  return `
    <section class="knowledge-rail-panel knowledge-analysis-run-panel" data-knowledge-analysis-panel data-analysis-layer="${escAttr(layerValue)}">
      <div class="panel-head compact knowledge-section-head">
        <div>
          <p class="eyebrow">ANALYSIS</p>
          <h3>지식 정리</h3>
        </div>
        <span class="pill subtle">${esc(knowledgeAnalysisLayerLabel(layerValue))}</span>
      </div>
      <div id="knowledgeAnalysisActionsMount">
        ${renderKnowledgeAnalysisActionsHtml(layerValue, visibleRows, selected)}
      </div>
      <div id="knowledgeAnalysisStatusMount">
        ${renderKnowledgeAnalysisStatusHtml(layerValue)}
      </div>
    </section>
  `;
}

function renderKnowledgeAnalysisStatus() {
  const panel = document.querySelector('[data-knowledge-analysis-panel]');
  if (!panel) return;
  const layer = String(panel.dataset.analysisLayer || knowledgeAnalysisSourceLayerForTab());
  const tab = knowledgeAnalysisTabForLayer(layer);
  const visibleRows = knowledgeAnalysisVisibleRows(layer);
  const selected = selectedWikiDocForTab(tab);
  const actions = document.getElementById('knowledgeAnalysisActionsMount');
  const status = document.getElementById('knowledgeAnalysisStatusMount');
  if (actions) actions.innerHTML = renderKnowledgeAnalysisActionsHtml(layer, visibleRows, selected);
  if (status) status.innerHTML = renderKnowledgeAnalysisStatusHtml(layer);
}

function renderWikiKnowledgeWorkbench(sidebar, detail) {
  if (!WIKI_TABS.has(String(state.knowledgeTab || ''))) {
    state.knowledgeTab = 'wiki';
  }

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
    const rows = filteredWikiRawDocs();
    const selected = state.wikiEditorMode === 'createRaw' ? null : selectedWikiDocForTab('raw');
    const analysisPanel = renderKnowledgeAnalysisPanel('raw', rows, selected);
    sidebar.innerHTML = `
      <div class="knowledge-column-stack knowledge-library-stack wiki-source-stack ${activeWikiFolderDraft('raw') ? 'has-folder-draft' : ''}">
        ${renderWikiRawToolbar()}
        ${analysisPanel}
        ${renderWikiFolderDraftPanel('raw')}
        <section class="knowledge-rail-panel knowledge-library-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">RAW LIBRARY</p>
              <h3>원본 목록</h3>
            </div>
            <span class="pill subtle">${esc(`${rows.length}개`)}</span>
          </div>
          <label class="field knowledge-search-field">
            <span>Raw 검색</span>
            <input id="wikiRawSearch" value="${escAttr(state.wikiRawSearch)}" placeholder="제목, 내용, 태그 검색" />
          </label>
        </section>
        <section class="knowledge-collection knowledge-list-section">
          <div class="wiki-structure-list">${renderWikiStructureList(rows, { layer: 'raw' })}</div>
        </section>
      </div>
    `;
    if (state.wikiEditorMode === 'createRaw') {
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(null, { editable: true, createMode: true, rawCreateMode: true }));
    } else {
      const editable = state.wikiEditorMode === 'edit' && String(state.wikiEditingPath || '') === String(selected?.path || '');
      setKnowledgeDetailHtml(detail, renderWikiDocDetail(selected, { editable }));
    }
  } else if (state.knowledgeTab === 'wiki') {
    const rows = filteredWikiPages();
    const selected = selectedWikiDocForTab('wiki');
    const analysisPanel = renderKnowledgeAnalysisPanel('wiki', rows, selected);
    sidebar.innerHTML = `
      <div class="knowledge-column-stack knowledge-library-stack wiki-navigator-stack ${activeWikiFolderDraft('wiki') ? 'has-folder-draft' : ''}">
        <section class="knowledge-rail-panel knowledge-library-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">WIKI NAVIGATOR</p>
              <h3>지식 구조</h3>
            </div>
            <div class="toolbar wrap">
              <button type="button" class="secondary" data-wiki-add-folder="wiki" data-wiki-folder-layer="wiki">폴더</button>
              <span class="pill subtle">Source에서 생성</span>
            </div>
          </div>
          <label class="field knowledge-search-field">
            <span>Wiki 검색</span>
            <input id="wikiDocSearch" value="${escAttr(state.wikiDocSearch)}" placeholder="Wiki 제목, 본문, 태그 검색" />
          </label>
          <p class="panel-copy wiki-navigator-count">${esc(`${rows.length}개 Wiki page`)}</p>
        </section>
        ${renderWikiFolderDraftPanel('wiki')}
        <section class="knowledge-collection knowledge-list-section">
          <div class="wiki-structure-list">${renderWikiStructureList(rows, { layer: 'wiki' })}</div>
        </section>
        ${analysisPanel}
        <section class="knowledge-rail-panel wiki-filter-panel">
          ${renderWikiNavigatorFilters(rows)}
        </section>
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
    stageBody.dataset.mobilePane = currentKnowledgeMobilePane(
      Boolean(selectedWikiDocForTab(state.knowledgeTab))
    );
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
          ${
            String(job.kind || '') === 'knowledge_analyze' && job.result?.summary?.global_summary
              ? `<div class="job-meta">${esc(job.result.summary.global_summary)}</div>`
              : ''
          }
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

  setValue('adminBaseUrl', cfg.upstream?.baseUrl || '');
  setValue('adminUpstreamTimeoutMs', cfg.provider?.upstreamTimeoutMs || 60000);

  setChecked('adminRagEnabledDefault', cfg.rag?.enabledDefault ?? true);
  setValue('adminDocTopKDefault', cfg.rag?.docTopKDefault || 20);
  setValue('adminContextMaxCharsTotal', cfg.rag?.contextMaxCharsTotal || 64000);
  setValue('adminContextDocsMaxChars', cfg.rag?.contextDocsMaxChars || 52000);
  setValue('adminFinalContextChunkCount', cfg.rag?.finalContextChunkCount || 20);
  setChecked('adminReversePacking', cfg.rag?.reversePacking ?? true);
  setValue('adminSourceDiversityCap', cfg.rag?.sourceDiversityCap || 2);
  setChecked('adminWikiSemanticSearchEnabled', cfg.wiki?.semanticSearchEnabled !== false);
  setValue('adminWikiSemanticScoreThreshold', cfg.wiki?.semanticScoreThreshold ?? 0.7);
  setValue('adminWikiEmbeddingProvider', cfg.wiki?.embeddingProvider || 'disabled');
  setValue('adminWikiEmbeddingModel', cfg.wiki?.embeddingModel || '');
  setValue('adminWikiEmbeddingDimensions', cfg.wiki?.embeddingDimensions || 0);
  setValue('adminWikiEmbeddingBaseUrl', cfg.wiki?.embeddingBaseUrl || '');
  setValue('adminWikiEmbeddingTokenEnv', cfg.wiki?.embeddingTokenEnv || 'UPSTREAM_BEARER_TOKEN');
  setValue('adminWikiEmbeddingTimeoutMs', cfg.wiki?.embeddingTimeoutMs || 60000);
  setChecked('adminWikiRerankEnabled', cfg.wiki?.rerankEnabled === true);
  setValue('adminWikiRerankModel', cfg.wiki?.rerankModel || 'woxpas-ai/bge-reranker-v2-m3-onnx');
  setValue('adminWikiRerankCandidateLimit', cfg.wiki?.rerankCandidateLimit || 24);
  setValue('adminWikiRerankBatchSize', cfg.wiki?.rerankBatchSize || 8);
  setValue('adminWikiRerankMaxLength', cfg.wiki?.rerankMaxLength || 512);
  setValue('adminWikiRerankTimeoutMs', cfg.wiki?.rerankTimeoutMs || 20000);
  setValue('adminWikiRerankScoreWeight', cfg.wiki?.rerankScoreWeight ?? 0.8);
  setChecked('adminWikiRerankAllowRemoteModels', cfg.wiki?.rerankAllowRemoteModels !== false);
  setValue('adminWikiRerankDtype', cfg.wiki?.rerankDtype || 'q8');

  setValue('adminLogLevel', cfg.logging?.level || 'INFO');
  setValue('adminLogRotateMaxBytes', bytesToAdminMegabytes(cfg.logging?.rotateMaxBytes, 20 * BYTES_PER_MB));
  setValue('adminLogRotateMaxFiles', cfg.logging?.rotateMaxFiles || 5);
  renderAdminUi();
  renderAdminModelCatalog();
  renderAdminOverview();
}

function readConfigForm() {
  const cfg = currentConfig();
  cfg.provider = cfg.provider || {};
  cfg.rag = cfg.rag || {};
  cfg.upstream = cfg.upstream || {};
  cfg.wiki = cfg.wiki || {};
  cfg.logging = cfg.logging || {};

  cfg.upstream.baseUrl = document.getElementById('adminBaseUrl').value.trim();
  cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
  cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
  cfg.upstream.modelMeta = normalizeStoredModelMeta(findAdminModelRecord(cfg.upstream.model));

  cfg.provider.upstreamTimeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 60000);

  cfg.rag.enabledDefault = Boolean(document.getElementById('adminRagEnabledDefault').checked);
  cfg.rag.docTopKDefault = ensurePositiveInt(document.getElementById('adminDocTopKDefault').value, 'Wiki Top-K', 20);
  cfg.rag.contextMaxCharsTotal = ensurePositiveInt(document.getElementById('adminContextMaxCharsTotal').value, '총 컨텍스트 예산', 64000);
  cfg.rag.contextDocsMaxChars = ensurePositiveInt(document.getElementById('adminContextDocsMaxChars').value, '문서 컨텍스트 예산', 52000);
  cfg.rag.finalContextChunkCount = ensurePositiveInt(document.getElementById('adminFinalContextChunkCount').value, 'Final Context Chunk Count', 20);
  cfg.rag.reversePacking = Boolean(document.getElementById('adminReversePacking').checked);
  cfg.rag.sourceDiversityCap = ensurePositiveInt(document.getElementById('adminSourceDiversityCap').value, 'Source Diversity Cap', 2);
  cfg.wiki.semanticSearchEnabled = Boolean(document.getElementById('adminWikiSemanticSearchEnabled').checked);
  cfg.wiki.semanticScoreThreshold = ensureUnitNumber(document.getElementById('adminWikiSemanticScoreThreshold').value, 'Semantic Score Cutoff', 0.7);
  cfg.wiki.embeddingProvider = document.getElementById('adminWikiEmbeddingProvider').value.trim() || 'disabled';
  cfg.wiki.embeddingModel = document.getElementById('adminWikiEmbeddingModel').value.trim();
  cfg.wiki.embeddingDimensions = cfg.wiki.embeddingProvider === 'disabled'
    ? previewPositiveInt(document.getElementById('adminWikiEmbeddingDimensions').value, 0, 0)
    : ensurePositiveInt(document.getElementById('adminWikiEmbeddingDimensions').value, 'Embedding Dimensions', 0);
  cfg.wiki.embeddingBaseUrl = document.getElementById('adminWikiEmbeddingBaseUrl').value.trim();
  cfg.wiki.embeddingTokenEnv = document.getElementById('adminWikiEmbeddingTokenEnv').value.trim();
  cfg.wiki.embeddingTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiEmbeddingTimeoutMs').value, 'Embedding Timeout', 60000, 1000);
  cfg.wiki.rerankEnabled = Boolean(document.getElementById('adminWikiRerankEnabled').checked);
  cfg.wiki.rerankProvider = 'local_transformers';
  cfg.wiki.rerankModel = document.getElementById('adminWikiRerankModel').value.trim() || 'woxpas-ai/bge-reranker-v2-m3-onnx';
  cfg.wiki.rerankCandidateLimit = ensurePositiveInt(document.getElementById('adminWikiRerankCandidateLimit').value, 'Rerank Candidates', 24);
  cfg.wiki.rerankBatchSize = ensurePositiveInt(document.getElementById('adminWikiRerankBatchSize').value, 'Rerank Batch', 8);
  cfg.wiki.rerankMaxLength = ensurePositiveInt(document.getElementById('adminWikiRerankMaxLength').value, 'Rerank Max Tokens', 512, 64);
  cfg.wiki.rerankTimeoutMs = ensurePositiveInt(document.getElementById('adminWikiRerankTimeoutMs').value, 'Rerank Timeout', 20000, 1000);
  cfg.wiki.rerankScoreWeight = Number(document.getElementById('adminWikiRerankScoreWeight').value || 0.8);
  cfg.wiki.rerankAllowRemoteModels = Boolean(document.getElementById('adminWikiRerankAllowRemoteModels').checked);
  cfg.wiki.rerankDtype = document.getElementById('adminWikiRerankDtype').value.trim() || 'q8';

  cfg.logging.level = document.getElementById('adminLogLevel').value;
  cfg.logging.rotateMaxBytes = ensureMegabytesToBytes(document.getElementById('adminLogRotateMaxBytes').value, 'Rotate Max Size', 20 * BYTES_PER_MB);
  cfg.logging.rotateMaxFiles = ensurePositiveInt(document.getElementById('adminLogRotateMaxFiles').value, 'Rotate Max Files', 5);

  if (Object.prototype.hasOwnProperty.call(cfg.upstream, 'token')) {
    delete cfg.upstream.token;
  }

  return cfg;
}

function buildPayload(messages, clientRequestId = '', attachments = []) {
  const payloadMessages = Array.isArray(messages) ? messages : [];
  const policyMessages = String(workspaceAnswerPolicyMessage?.content || '').trim()
    ? [workspaceAnswerPolicyMessage]
    : [];
  const attachmentMetadata = chatAttachmentMetadataList(attachments);
  return {
    model: state.model,
    messages: [...policyMessages, ...payloadMessages],
    stream: state.stream,
    max_tokens: WORKSPACE_CHAT_MAX_TOKENS,
    metadata: {
      rag: {
        enabled: Boolean(state.ragEnabled && !attachmentMetadata.length),
        doc_top_k: Number(state.docTopK)
      },
      thread_id: state.threadId,
      ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {}),
      ...(clientRequestId ? { client_request_id: clientRequestId } : {})
    }
  };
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

  const prepared = await window.appApi.prepareRagChat(payload);
  if (!prepared || prepared.skipped) {
    return payload;
  }

  const ragTrace = prepared.ragTrace && typeof prepared.ragTrace === 'object' ? prepared.ragTrace : {};
  if (ragTrace && Object.keys(ragTrace).length > 0) {
    applyRagTraceToDebug(ragTrace);
  }
  state.ragSearching = false;
  renderStatusSummary();
  showChatNotice('Wiki RAG ready. Sending request...', 'neutral');

  return {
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
}

async function submitChatWithCompactionFallback(text, streamRequestId, clientRequestId, attachments = []) {
  const attempts = buildChatAttempts(text, attachments);
  let lastOutput = null;

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index];
    if (index > 0) {
      showChatNotice(attempt.notice, 'warning');
      await nextPaintFrame();
    }

    const payload = buildPayload(attempt.messages, clientRequestId, attachments);
    if (streamRequestId) payload.streamRequestId = streamRequestId;

    const preparedPayload = await prepareRagPayloadForSend(payload);
    if (state.cancelingChat) {
      const abortErr = new Error('chat_aborted:renderer_canceled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const output = await window.appApi.testChat(preparedPayload);
    lastOutput = output;
    if (!isPayloadTooLargeResponse(output) || index === attempts.length - 1) {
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
    strict: Boolean(options.strict)
  };
}

async function refreshRuntimeModels() {
  state.modelOptionsLoading = true;
  state.modelOptionsError = '';
  state.modelOptionsSourceUrl = '';
  renderModelSelect();
  try {
    const result = await window.appApi.listProviderModels();
    state.modelOptions = Array.isArray(result?.models) ? result.models : [];
    state.modelOptionsSourceUrl = String(result?.sourceUrl || '').trim();
    state.modelOptionsError = String(result?.error || '').trim();
    if (!state.modelOptions.length) {
      state.modelOptions = [fallbackModelRecord()];
    }
  } catch (err) {
    state.modelOptions = [fallbackModelRecord()];
    state.modelOptionsError = err.message;
  } finally {
    state.modelOptionsLoading = false;
    renderModelSelect();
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
    state.adminModelOptionsError = '백엔드 Base URL을 입력하세요.';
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
  renderBulkQuerySummary();
  renderBulkQuerySelectionPanel();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
  renderOpsSummary();
  renderStatusSummary();
  renderAdminOverview();
  renderAdminVectorStatus();
}

async function refreshAnalysisCatalog() {
  if (typeof window.appApi.listAnalysisResults !== 'function') {
    state.analysisResults = [];
    return [];
  }
  const rows = await window.appApi.listAnalysisResults({ kbId: 'default' });
  state.analysisResults = Array.isArray(rows) ? rows : [];
  return state.analysisResults;
}

async function refreshActiveAnalysisResult(preferredJobId = '') {
  const latestCompleted = latestCompletedAnalysisJob();
  const candidateJobId =
    String(preferredJobId || latestCompleted?.job_id || state.analysisResults?.[0]?.job_id || '').trim();
  if (!candidateJobId) {
    if (!activeAnalysisJob()) {
      state.activeAnalysisResult = null;
    }
    return state.activeAnalysisResult;
  }
  if (String(state.activeAnalysisResult?.job_id || '') === candidateJobId) {
    return state.activeAnalysisResult;
  }
  if (typeof window.appApi.getAnalysisResult === 'function') {
    try {
      state.activeAnalysisResult = await window.appApi.getAnalysisResult({ jobId: candidateJobId });
      return state.activeAnalysisResult;
    } catch {
      // Fall through to cached in-memory job result below.
    }
  }
  if (latestCompleted?.job_id === candidateJobId && latestCompleted.result && typeof latestCompleted.result === 'object') {
    state.activeAnalysisResult = latestCompleted.result;
  }
  return state.activeAnalysisResult;
}

async function refreshBulkQueryCatalog() {
  if (typeof window.appApi.listBulkQueryResults !== 'function') {
    state.bulkQueryResults = [];
    return [];
  }
  const rows = await window.appApi.listBulkQueryResults({ kbId: 'default' });
  state.bulkQueryResults = Array.isArray(rows) ? rows : [];
  return state.bulkQueryResults;
}

async function refreshWikiState() {
  if (typeof window.appApi?.wikiInit !== 'function') return;
  await window.appApi.wikiInit();
  const [stats, docs, folders] = await Promise.all([
    window.appApi.wikiStats(),
    window.appApi.wikiListDocs({ limit: 1000 }),
    typeof window.appApi.wikiListFolders === 'function' ? window.appApi.wikiListFolders({}) : []
  ]);
  state.wikiStats = stats || null;
  state.wikiDocs = Array.isArray(docs) ? docs : [];
  state.wikiFolders = Array.isArray(folders) ? folders : [];
  syncBulkQueryDocSources();
  if (state.wikiCategoryFilter !== 'all' && !wikiAvailableCategories().includes(state.wikiCategoryFilter)) {
    state.wikiCategoryFilter = 'all';
  }
  const knownWikiPaths = new Set(state.wikiDocs.map((row) => String(row.path || '')).filter(Boolean));
  state.wikiDocDetails = Object.fromEntries(
    Object.entries(wikiDocDetailCache()).filter(([docPath]) => knownWikiPaths.has(docPath))
  );

  if (!wikiDocByPath(state.wikiSelectedPath)) {
    state.wikiSelectedPath = wikiDocByPath('index.md')?.path || state.wikiDocs[0]?.path || '';
  }
  await refreshSelectedWikiDocDetail();
  await Promise.all(['index.md', 'schema.md', 'log.md']
    .filter((docPath) => knownWikiPaths.has(docPath))
    .map((docPath) => loadWikiDocDetail(docPath).catch(() => null)));
  renderAdminVectorStatus();
}

async function refreshActiveBulkQueryResult(preferredJobId = '') {
  const latestCompleted = latestCompletedBulkQueryJob();
  const candidateJobId = String(
    preferredJobId || state.selectedBulkQueryRunId || latestCompleted?.job_id || state.bulkQueryResults?.[0]?.job_id || state.activeBulkQueryJobId || ''
  ).trim();
  if (!candidateJobId) {
    if (!activeBulkQueryJob()) {
      state.activeBulkQueryResult = null;
      state.activeBulkQueryTrace = [];
    }
    return state.activeBulkQueryResult;
  }
  if (String(state.activeBulkQueryResult?.job_id || '') === candidateJobId) {
    return state.activeBulkQueryResult;
  }
  if (typeof window.appApi.getBulkQueryResult === 'function') {
    try {
      state.activeBulkQueryResult = await window.appApi.getBulkQueryResult({ jobId: candidateJobId });
      return state.activeBulkQueryResult;
    } catch {
      // Fall through to in-memory job result below.
    }
  }
  if (latestCompleted?.job_id === candidateJobId && latestCompleted.result && typeof latestCompleted.result === 'object') {
    state.activeBulkQueryResult = latestCompleted.result;
  }
  return state.activeBulkQueryResult;
}

async function refreshActiveBulkQueryTrace(preferredJobId = '') {
  const candidateJobId = String(preferredJobId || state.selectedBulkQueryRunId || state.activeBulkQueryResult?.job_id || state.activeBulkQueryJobId || '').trim();
  if (!candidateJobId || typeof window.appApi.getBulkQueryTrace !== 'function') {
    state.activeBulkQueryTrace = [];
    return state.activeBulkQueryTrace;
  }
  try {
    const rows = await window.appApi.getBulkQueryTrace({ jobId: candidateJobId });
    state.activeBulkQueryTrace = Array.isArray(rows) ? rows : [];
  } catch {
    state.activeBulkQueryTrace = [];
  }
  return state.activeBulkQueryTrace;
}

async function syncAnalysisState(options = {}) {
  const activeJob = activeAnalysisJob();
  const latestCompleted = latestCompletedAnalysisJob();
  state.activeAnalysisJobId = String(
    activeJob?.job_id || latestCompleted?.job_id || state.activeAnalysisJobId || state.analysisResults?.[0]?.job_id || ''
  ).trim();

  if (options.refreshCatalog) {
    await refreshAnalysisCatalog();
  }
  const result = await refreshActiveAnalysisResult(options.preferredJobId || latestCompleted?.job_id || '');
  const completedJobId = String(latestCompleted?.job_id || '').trim();
  if (
    completedJobId &&
    String(result?.job_id || '').trim() === completedJobId &&
    completedJobId !== String(state.lastAppliedAnalysisJobId || '').trim()
  ) {
    state.lastAppliedAnalysisJobId = completedJobId;
    await refreshAnalysisCatalog();
    await refreshKbStats({ skipAnalysisCatalog: true });
  }
  if (options.renderKnowledge) {
    renderKnowledgeSummary();
    renderKnowledgeWorkbench();
  }
}

async function syncBulkQueryState(options = {}) {
  const activeJob = activeBulkQueryJob();
  const latestCompleted = latestCompletedBulkQueryJob();
  state.activeBulkQueryJobId = String(
    activeJob?.job_id || latestCompleted?.job_id || state.activeBulkQueryJobId || state.bulkQueryResults?.[0]?.job_id || ''
  ).trim();
  if (options.preferredJobId) {
    state.selectedBulkQueryRunId = String(options.preferredJobId || '').trim();
  } else if (!String(state.selectedBulkQueryRunId || '').trim()) {
    state.selectedBulkQueryRunId = String(state.activeBulkQueryJobId || state.bulkQueryResults?.[0]?.job_id || '').trim();
  }

  if (options.refreshCatalog) {
    await refreshBulkQueryCatalog();
  }
  await refreshActiveBulkQueryResult(options.preferredJobId || state.selectedBulkQueryRunId || latestCompleted?.job_id || '');
  await refreshActiveBulkQueryTrace(options.preferredJobId || state.selectedBulkQueryRunId || latestCompleted?.job_id || '');
  renderBulkQuerySummary();
  renderBulkQuerySelectionPanel();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
  renderBulkQueryPickerModal();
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

async function refreshKbStats(options = {}) {
  const tasks = [
    refreshWikiState()
  ];
  if (!options.skipAnalysisCatalog) {
    tasks.push(refreshAnalysisCatalog());
  }
  if (!options.skipBulkQueryCatalog) {
    tasks.push(refreshBulkQueryCatalog());
  }
  await Promise.all(tasks);
  syncBulkQueryDocSources();
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderAdminWikiSystemPanel();
  renderBulkQuerySummary();
  renderBulkQuerySelectionPanel();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
  renderBulkQueryPickerModal();
}

async function refreshTokenMeta() {
  const profileId = currentProfileId();
  state.tokenMeta = await window.appApi.upstreamTokenMeta({ profileId });
  renderTokenMeta();
}

async function refreshHistory(options = {}) {
  const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
  const forceScrollUserToken = state.workspaceChatUserScrollToken;
  const [recent, threads, meta] = await Promise.all([
    window.appApi.listHistory({ limit: HISTORY_RECENT_LIMIT }),
    typeof window.appApi.listHistoryThreads === 'function' ? window.appApi.listHistoryThreads() : [],
    window.appApi.historyMeta()
  ]);
  state.historyMeta = meta;

  const workspacePreferredThreadId = state.historyInitialized
    ? String(options.preferredThreadId || state.threadId || '').trim()
    : String(options.preferredThreadId || meta?.lastActiveThreadId || createNewThreadId()).trim();
  const reviewPreferredThreadId = String(options.preferredHistoryThreadId || state.historyReviewThreadId || workspacePreferredThreadId).trim();
  const threadIdsToLoad = [
    ...new Set([workspacePreferredThreadId, reviewPreferredThreadId].filter(Boolean))
  ];
  const threadMessageLists = await Promise.all(
    threadIdsToLoad.map((threadId) => window.appApi.listHistory({ threadId, limit: HISTORY_ACTIVE_THREAD_LIMIT }))
  );
  const all = mergeHistoryMessages(recent || [], ...threadMessageLists);
  const groups = getThreadGroups(all || [], threads || []);
  const preferredThreadId = workspacePreferredThreadId;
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
}

async function refreshJobs() {
  state.jobs = (await window.appApi.listJobs({ limit: 50 })) || [];
  const active = state.jobs.find((job) => !TERMINAL_JOB_STATUSES.has(String(job.status || '')));
  const cancelEl = document.getElementById('cancelJobId');
  if (cancelEl && active?.job_id) cancelEl.value = active.job_id;
  setValue('jobFilter', state.jobFilter);
  await syncAnalysisState();
  await syncBulkQueryState({ refreshCatalog: true });
  await syncWikiImportState();
  renderWikiImportStatus();
  renderKnowledgeAnalysisStatus();
  renderJobs();
  renderOpsSummary();
  setInfo('jobsRaw', state.jobs);
}

function clearPendingStream() {
  state.pendingMessages = [];
  state.activeStreamRequestId = '';
}

function visiblePendingMessages() {
  return (Array.isArray(state.pendingMessages) ? state.pendingMessages : [])
    .map((msg) => ({ ...msg, streaming: false }))
    .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim());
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
  const fallbackMessages = visiblePendingMessages();
  const requestedForceScrollToBottom = Boolean(options.forceScrollToBottom);
  const forceScrollUserToken = state.workspaceChatUserScrollToken;
  const shouldForceScrollToBottom = () => shouldHonorAsyncWorkspaceForceScroll(requestedForceScrollToBottom, forceScrollUserToken);
  try {
    await refreshHistory(options);
    state.pendingMessages = fallbackMessages.filter((msg) => !hasMatchingHistoryMessage(msg));
    state.activeStreamRequestId = '';
    renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
  } catch {
    state.pendingMessages = fallbackMessages;
    renderWorkspaceConversation({ forceScrollToBottom: shouldForceScrollToBottom() });
  }
}

function beginPendingStream(promptText, streamEnabled, clientRequestId = '', attachments = []) {
  const now = Date.now();
  const attachmentMetadata = chatAttachmentMetadataList(attachments);
  const metadata = {
    ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
    ...(attachmentMetadata.length ? { attachments: attachmentMetadata } : {})
  };
  const existingPending = visiblePendingMessages()
    .filter((msg) => !clientRequestId || messageClientRequestId(msg) !== clientRequestId);
  state.pendingMessages = [
    ...existingPending,
    { role: 'user', content: promptText, created_at: now, metadata_json: metadata }
  ];
  if (streamEnabled) {
    state.pendingMessages.push({ role: 'assistant', content: '', created_at: now + 1, streaming: true, metadata_json: metadata });
  }
  renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
}

function releaseActiveChatRequest() {
  state.activeChatRequestId = '';
  state.activeStreamRequestId = '';
  state.sending = false;
  state.cancelingChat = false;
  state.ragSearching = false;
  syncChatComposerState();
}

function finalizeCanceledPendingChat() {
  state.activeStreamRequestId = '';
  state.pendingMessages = state.pendingMessages
    .map((msg) => ({ ...msg, streaming: false }))
    .filter((msg) => msg.role !== 'assistant' || String(msg.content || '').trim());
  renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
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
  if (!event || event.streamRequestId !== state.activeStreamRequestId) return;
  const pendingAssistant = state.pendingMessages.find((msg) => msg.role === 'assistant');
  if (event.ragTrace) {
    applyRagTraceToDebug(event.ragTrace);
    if (pendingAssistant) {
      pendingAssistant.metadata_json = {
        ...(pendingAssistant.metadata_json || {}),
        rag_trace: event.ragTrace
      };
      pendingAssistant.rag_trace = event.ragTrace;
      renderWorkspaceConversation();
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
    renderWorkspaceConversation();
  }
  if (event.reasoning && pendingAssistant) {
    pendingAssistant.reasoning_content = `${String(pendingAssistant.reasoning_content || '')}${event.reasoning}`;
    pendingAssistant.metadata_json = {
      ...(pendingAssistant.metadata_json || {}),
      reasoning_content: pendingAssistant.reasoning_content
    };
    if (!pendingAssistant.content) {
      state.ragSearching = false;
      showChatNotice('thinking을 수신 중입니다...', 'neutral');
      renderStatusSummary();
    }
    renderWorkspaceConversation();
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
    renderWorkspaceConversation();
    renderStatusSummary();
  }
  if (event.error) {
    showChatNotice(`스트림 파싱 경고: ${event.error}`, 'warning');
  }
}

function queueWikiMaterializeStreamRender() {
  if (state.wikiMaterializeStreamRenderQueued) return;
  state.wikiMaterializeStreamRenderQueued = true;
  const schedule = typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame.bind(window)
    : (callback) => window.setTimeout(callback, 16);
  schedule(() => {
    state.wikiMaterializeStreamRenderQueued = false;
    renderKnowledgeWorkbench();
    const liveEditor = document.querySelector('.wiki-materialize-stream-editor');
    if (liveEditor) liveEditor.scrollTop = liveEditor.scrollHeight;
    const thinkingBody = document.querySelector('.wiki-materialize-thinking-body');
    if (thinkingBody) thinkingBody.scrollTop = thinkingBody.scrollHeight;
  });
}

function handleWikiMaterializeStream(event) {
  if (!event || event.streamRequestId !== state.wikiMaterializeStreamRequestId) return;
  const rawPath = String(event.path || state.wikiMaterializingPath || '').trim();
  if (!rawPath) return;
  const previous = activeMaterializeStreamForRaw(rawPath) || {
    streamRequestId: event.streamRequestId,
    content: '',
    reasoning: '',
    startedAt: Date.now()
  };
  const next = {
    ...previous,
    streamRequestId: event.streamRequestId,
    content: `${String(previous.content || '')}${String(event.delta || '')}`,
    reasoning: `${String(previous.reasoning || '')}${String(event.reasoning || '')}`,
    done: Boolean(event.done),
    error: String(event.error || previous.error || '')
  };
  state.wikiMaterializeStreamDrafts = {
    ...(state.wikiMaterializeStreamDrafts || {}),
    [rawPath]: next
  };
  if (event.delta || event.reasoning || event.done) {
    queueWikiMaterializeStreamRender();
  }
  if (event.error) {
    showIngestNotice(`LLM stream error: ${event.error}`, 'warning');
  }
}

async function refreshRagSearchDebug(query) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    state.ragSearchDebug = null;
    state.ragSearchDebugRequestId = '';
    renderStatusSummary();
    return;
  }
  const requestId = `rag-search-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.ragSearchDebugRequestId = requestId;
  state.ragSearchDebug = { query: cleanQuery, status: 'searching', hits: [] };
  renderStatusSummary();
  try {
    const hits = await window.appApi.wikiSearch({
      query: cleanQuery,
      limit: Number(state.docTopK || 20),
      semantic: true,
      debug: true
    });
    const resultHits = Array.isArray(hits) ? hits : Array.isArray(hits?.hits) ? hits.hits : [];
    const resultDebug = hits && typeof hits === 'object' && !Array.isArray(hits) ? hits.debug || {} : {};
    if (state.ragSearchDebugRequestId !== requestId) return;
    const existingTrace = state.ragSearchDebug?.ragTrace || null;
    state.ragSearchDebug = {
      query: cleanQuery,
      status: 'done',
      hits: resultHits,
      terms: Array.isArray(resultDebug.terms) ? resultDebug.terms : [],
      bm25Query: String(resultDebug.bm25Query || '').trim(),
      trigramQuery: String(resultDebug.trigramQuery || '').trim(),
      ...(existingTrace ? { ragTrace: existingTrace } : {})
    };
  } catch (err) {
    if (state.ragSearchDebugRequestId !== requestId) return;
    const existingTrace = state.ragSearchDebug?.ragTrace || null;
    state.ragSearchDebug = {
      query: cleanQuery,
      status: 'error',
      hits: [],
      error: err.message,
      ...(existingTrace ? { ragTrace: existingTrace } : {})
    };
  } finally {
    if (state.ragSearchDebugRequestId === requestId) renderStatusSummary();
  }
}

async function sendChat() {
  if (state.sending) return;
  const promptEl = workspacePromptElement();
  if (!promptEl) return;
  const attachmentsForSend = [...(Array.isArray(state.chatAttachments) ? state.chatAttachments : [])];
  const rawText = String(state.chatDraft || promptEl.value || '').trim();
  const text = rawText || (attachmentsForSend.length ? CHAT_IMAGE_DEFAULT_PROMPT : '');
  if (!text && !attachmentsForSend.length) return;

  state.model = (document.getElementById('workspaceModelSelect')?.value || state.model).trim() || fallbackModelId();
  renderModelSelect();

  const streamRequestId = state.stream ? `stream-${Date.now()}-${Math.random().toString(16).slice(2)}` : '';
  const clientRequestId = `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.activeChatRequestId = clientRequestId;
  state.activeStreamRequestId = streamRequestId;
  state.sending = true;
  state.cancelingChat = false;
  state.agenticEnabled = false;
  state.ragSearching = Boolean(state.ragEnabled && !attachmentsForSend.length);
  if (!state.ragSearching) {
    state.ragSearchDebug = null;
    state.ragSearchDebugRequestId = '';
  }
  promptEl.value = '';
  state.chatDraft = '';
  state.chatAttachments = [];
  resizeWorkspacePrompt();
  renderChatAttachmentPreview();
  beginPendingStream(text, Boolean(streamRequestId), clientRequestId, attachmentsForSend);
  showChatNotice(
    attachmentsForSend.length
      ? '이미지를 포함해 멀티모달 요청을 전송합니다.'
      : state.ragEnabled
        ? 'Wiki RAG 검색 중입니다...'
        : 'RAG 없이 요청을 전송합니다.',
    attachmentsForSend.length ? 'neutral' : state.ragEnabled ? 'warning' : 'neutral'
  );
  syncChatComposerState();

  try {
    const output = await submitChatWithCompactionFallback(text, streamRequestId, clientRequestId, attachmentsForSend);
    if (output?.ragTrace) {
      applyRagTraceToDebug(output.ragTrace);
    }

    state.ragSearching = false;
    renderStatusSummary();

    if (output?.status >= 200 && output?.status < 300) {
      if (!state.stream) {
        const assistantText = parseAssistantFromCompletion(output) || parseAssistantFromSse(output?.sse);
        showChatNotice(assistantText ? '응답을 받았습니다.' : '응답을 받았지만 텍스트가 비어 있습니다.', assistantText ? 'good' : 'warning');
      } else {
        showChatNotice('스트리밍 응답이 완료되었습니다.', 'good');
      }
      await refreshHistoryPreservingPending({ forceScrollToBottom: true });
    } else {
      await refreshHistoryPreservingPending({ forceScrollToBottom: true });
      const message = output?.body?.error?.message || `HTTP ${output?.status || 'unknown'}`;
      showChatNotice(`요청 실패: ${message}`, 'danger');
    }
  } catch (err) {
    if (isChatAbortError(err)) {
      finalizeCanceledPendingChat();
      await refreshHistoryPreservingPending({ forceScrollToBottom: true });
      showChatNotice('응답 생성을 중단했습니다.', 'warning');
    } else {
      await refreshHistoryPreservingPending({ forceScrollToBottom: true });
      showChatNotice(`오류: ${err.message}`, 'danger');
    }
  } finally {
    releaseActiveChatRequest();
  }
}

async function runWikiAction(fn, successMessage = 'LLM Wiki 작업이 완료되었습니다.') {
  return withUiBusy(async () => {
    try {
      const out = await fn();
      setInfo('ingestResult', out);
      const message = typeof successMessage === 'function' ? successMessage(out) : successMessage;
      if (message) {
        showIngestNotice(message, 'good');
      }
      await refreshWikiState();
      renderKnowledgeSummary();
      renderKnowledgeWorkbench();
      renderWorkspaceSidebar();
      return out;
    } catch (err) {
      showIngestNotice(`오류: ${err.message}`, 'danger');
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
    summary: host.querySelector('.wiki-materialize-summary')?.value || '',
    tags: parseTags(host.querySelector('.wiki-materialize-tags')?.value || ''),
    bodyMarkdown: bodyEditor?.value || ''
  };
}

async function startKnowledgeAnalysisFromKnowledge(mode = 'all', sourceLayer = knowledgeAnalysisSourceLayerForTab()) {
  const layer = String(sourceLayer || 'raw') === 'wiki' ? 'wiki' : 'raw';
  if (activeAnalysisJob()) {
    showIngestNotice('이미 지식 정리 작업이 진행 중입니다.', 'warning');
    return;
  }

  const runMode = String(mode || 'all');
  const tab = knowledgeAnalysisTabForLayer(layer);
  const selected = selectedWikiDocForTab(tab);
  const visibleRows = knowledgeAnalysisVisibleRows(layer);
  let scope = 'all';
  let sourceUris = [];

  if (runMode === 'current') {
    if (!isKnowledgeAnalysisEligibleDoc(selected, layer)) {
      showIngestNotice('분석할 수 있는 현재 문서가 없습니다.', 'warning');
      return;
    }
    scope = 'selected';
    sourceUris = [knowledgeAnalysisSourceUri(selected)];
  } else if (runMode === 'visible') {
    sourceUris = knowledgeAnalysisEligibleRows(layer, visibleRows).map(knowledgeAnalysisSourceUri).filter(Boolean);
    if (!sourceUris.length) {
      showIngestNotice('보이는 목록에 분석할 수 있는 문서가 없습니다.', 'warning');
      return;
    }
    scope = 'selected';
  } else if (!knowledgeAnalysisEligibleRows(layer).length) {
    showIngestNotice('분석할 수 있는 문서가 없습니다.', 'warning');
    return;
  }

  const cfg = currentConfig();
  const layerLabel = knowledgeAnalysisLayerLabel(layer);
  const targetLabel = runMode === 'current'
    ? `현재 ${layerLabel} 문서`
    : runMode === 'visible'
      ? `보이는 ${layerLabel} 목록`
      : `전체 ${layerLabel}`;

  try {
    renderKnowledgeAnalysisStatus();
    showIngestNotice(`${targetLabel} 지식 정리를 시작합니다.`, 'warning');
    const out = await window.appApi.startKnowledgeAnalysisJob({
      kbId: 'default',
      sourceLayer: layer,
      scope,
      sourceUris,
      goal: `${targetLabel}의 핵심 내용, 주제, 엔티티, 중복 후보를 정리합니다.`,
      writebackMode: String(cfg.rag?.agenticAnalysisWritebackMode || 'both')
    });
    state.activeAnalysisJobId = String(out?.job_id || '').trim();
    await refreshJobs();
    renderKnowledgeWorkbench();
  } catch (err) {
    showIngestNotice(`지식 정리 시작 실패: ${err.message}`, 'danger');
    renderKnowledgeAnalysisStatus();
  }
}

async function startBulkQuery() {
  try {
    const query = String(state.bulkQueryText || '').trim();
    const sourceUris = [...selectedBulkQuerySourceSet()];
    if (!query) {
      showBulkQueryNotice('KB 생성 질의를 입력하세요.', 'warning');
      return;
    }
    if (currentBulkQueryScopeUsesSelection() && sourceUris.length === 0) {
      showBulkQueryNotice('KB 생성 대상 문서를 하나 이상 선택하세요.', 'warning');
      return;
    }
    const payload = {
      kbId: 'default',
      sourceLayer: normalizeBulkQuerySourceLayer(state.bulkQuerySourceLayer),
      query,
      scope: String(state.bulkQueryScope || 'selected_sources'),
      sourceUris,
      scanUnit: String(state.bulkQueryScanUnit || 'auto'),
      saveMode: 'derived_doc'
    };
    const out = await window.appApi.startBulkQueryJob(payload);
    state.activeBulkQueryJobId = String(out?.job_id || '').trim();
    state.selectedBulkQueryRunId = state.activeBulkQueryJobId;
    state.activeBulkQueryResult = null;
    state.activeBulkQueryTrace = [];
    showBulkQueryNotice(
      state.activeBulkQueryJobId
        ? `KB 생성 작업을 시작했습니다. job=${state.activeBulkQueryJobId}`
        : 'KB 생성 작업을 시작했습니다.',
      'warning'
    );
    await Promise.all([refreshJobs(), refreshBulkQueryCatalog()]);
    renderKnowledgeSummary();
    renderBulkQuerySummary();
    renderWorkspaceSidebar();
    renderWorkspaceConversation();
  } catch (err) {
    showBulkQueryNotice(`오류: ${err.message}`, 'danger');
  }
}

async function saveBulkQueryDerivedDoc(jobId) {
  try {
    const out = await window.appApi.saveBulkQueryResult({ kbId: 'default', jobId });
    state.lastSavedBulkQueryJobId = String(jobId || '').trim();
    state.activeBulkQueryResult = null;
    showBulkQueryNotice(
      `KB 답변 문서를 저장했습니다. ${String(out?.title || out?.source_uri || '').trim() || jobId}`,
      'good'
    );
    await Promise.all([refreshBulkQueryCatalog(), syncBulkQueryState({ preferredJobId: jobId }), refreshKbStats()]);
  } catch (err) {
    showBulkQueryNotice(`오류: ${err.message}`, 'danger');
  }
}

async function copyBulkQueryResult(mode = 'markdown') {
  try {
    const result = state.activeBulkQueryResult;
    const text = mode === 'json' ? bulkQueryResultJson(result) : bulkQueryResultMarkdown(result);
    if (!text) {
      showBulkQueryNotice('복사할 문서가 없습니다.', 'warning');
      return;
    }
    await copyTextToClipboard(text);
    showBulkQueryNotice(`${mode === 'json' ? 'JSON 근거' : 'Markdown 문서'}를 클립보드에 복사했습니다.`, 'good');
  } catch (err) {
    showBulkQueryNotice(`오류: ${err.message}`, 'danger');
  }
}

async function saveAdminConfig() {
  try {
    const config = readConfigForm();
    state.configSnapshot = await window.appApi.saveRuntimeConfig({ config });
    syncConfigForm();
    setInfo('opsRawConfig', state.configSnapshot);
    showAdminNotice(
      state.configSnapshot.restartRequired
        ? '설정을 저장했습니다. upstream 연결값은 즉시 반영됐고, 일부 항목은 재시작 후 적용됩니다.'
        : '설정을 저장했습니다. upstream 연결값이 즉시 반영되었습니다.',
      state.configSnapshot.restartRequired ? 'warning' : 'good'
    );
    await Promise.all([refreshStatus(), refreshTokenMeta()]);
    await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
  } catch (err) {
    showAdminNotice(`설정 저장 실패: ${err.message}`, 'danger');
  }
}

async function rebuildAdminVectorIndex() {
  const button = document.getElementById('adminRebuildVectorIndexBtn');
  if (button) button.disabled = true;
  showAdminNotice('Wiki vector index를 재색인하는 중입니다.', 'neutral');
  try {
    const out = await window.appApi.wikiRebuildVectorIndex({});
    await Promise.all([refreshWikiState(), refreshStatus()]);
    renderAdminVectorStatus();
    const processed = Number(out?.processed || 0);
    const skipped = Number(out?.skipped || 0);
    const failed = Number(out?.failed || 0);
    if (out?.ok === false || failed > 0) {
      showAdminNotice(`Vector 재색인이 실패했습니다. failed=${formatNumber(failed)}`, 'danger');
    } else if (out?.reason === 'embedding_disabled') {
      showAdminNotice(`Semantic embedding이 비활성화되어 ${formatNumber(skipped)}개 Wiki 문서를 skip했습니다.`, 'neutral');
    } else {
      showAdminNotice(`Vector 재색인이 완료되었습니다. processed=${formatNumber(processed)}`, 'good');
    }
  } catch (err) {
    showAdminNotice(`Vector 재색인 실패: ${err.message}`, 'danger');
  } finally {
    if (button) button.disabled = false;
  }
}

async function retryAdminVectorSync() {
  const button = document.getElementById('adminRetryVectorSyncBtn');
  if (button) button.disabled = true;
  showAdminNotice('Wiki vector sync 대기열을 처리하는 중입니다.', 'neutral');
  try {
    const out = await window.appApi.wikiRetryVectorSync({ limit: 1000 });
    await Promise.all([refreshWikiState(), refreshStatus()]);
    renderAdminVectorStatus();
    const processed = Number(out?.processed || 0);
    const skipped = Number(out?.skipped || 0);
    const failed = Number(out?.failed || 0);
    if (out?.ok === false || failed > 0) {
      showAdminNotice(`Vector sync 재시도가 실패했습니다. failed=${formatNumber(failed)}`, 'danger');
    } else if (out?.reason === 'embedding_disabled') {
      showAdminNotice(`Semantic embedding이 비활성화되어 ${formatNumber(skipped)}개 대기열 항목을 skip했습니다.`, 'neutral');
    } else {
      showAdminNotice(`Vector sync 재시도가 완료되었습니다. processed=${formatNumber(processed)}`, 'good');
    }
  } catch (err) {
    showAdminNotice(`Vector sync 재시도 실패: ${err.message}`, 'danger');
  } finally {
    if (button) button.disabled = false;
  }
}

async function saveAdminWikiSchema() {
  try {
    const bodyMarkdown = document.getElementById('adminWikiSchemaBody')?.value || '';
    await window.appApi.wikiUpdateDoc({
      path: 'schema.md',
      title: 'LLM Wiki Schema',
      summary: 'Operational rules for the LLM Wiki maintainer',
      tags: ['schema', 'system'],
      bodyMarkdown,
      status: 'active'
    });
    await refreshWikiState();
    renderAdminUi();
    showAdminNotice('Wiki Schema를 저장했습니다.', 'good');
  } catch (err) {
    showAdminNotice(`Wiki Schema 저장 실패: ${err.message}`, 'danger');
  }
}

async function cancelSelectedJob(jobId) {
  if (!jobId) return;
  try {
    const bulkJob = activeBulkQueryJob();
    const analysisJob = activeAnalysisJob();
    const isBulkJob = String(bulkJob?.job_id || '') === String(jobId || '');
    const isAnalysisJob = String(analysisJob?.job_id || '') === String(jobId || '');
    await window.appApi.cancelJob({ jobId });
    if (isBulkJob) {
      showBulkQueryNotice('KB 생성 작업 취소를 요청했습니다.', 'warning');
    }
    if (isAnalysisJob) {
      showIngestNotice('지식 정리 작업 취소를 요청했습니다.', 'warning');
    }
    await refreshJobs();
    if (isBulkJob) {
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceSidebar();
      renderWorkspaceConversation();
    }
    if (isAnalysisJob) {
      renderKnowledgeAnalysisStatus();
    }
  } catch (err) {
    setInfo('jobsRaw', `오류: ${err.message}`);
    if (String(activeBulkQueryJob()?.job_id || '') === String(jobId || '')) {
      showBulkQueryNotice(`취소 실패: ${err.message}`, 'danger');
    }
    if (String(activeAnalysisJob()?.job_id || '') === String(jobId || '')) {
      showIngestNotice(`지식 정리 취소 실패: ${err.message}`, 'danger');
    }
  }
}

function bindEvents() {
  document.getElementById('openNavBtn').addEventListener('click', () => {
    document.body.classList.add('nav-open');
  });
  document.getElementById('closeNavBtn').addEventListener('click', () => {
    document.body.classList.remove('nav-open');
  });
  document.getElementById('navScrim').addEventListener('click', () => {
    document.body.classList.remove('nav-open');
  });

  document.querySelectorAll('[data-quick-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.quickView));
  });

  document.getElementById('newThreadBtn').addEventListener('click', async () => {
    if (currentWorkspaceMode() === 'bulk') {
      state.selectedBulkQueryRunId = '';
      state.activeBulkQueryResult = null;
      state.activeBulkQueryTrace = [];
      state.bulkQueryText = '';
      const promptEl = workspacePromptElement();
      if (promptEl) {
        promptEl.value = '';
        resizeWorkspacePrompt();
        promptEl.focus();
      }
      renderWorkspaceSidebar();
      renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
      showBulkQueryNotice('새 KB 생성 실행을 준비했습니다.', 'neutral');
      return;
    }
    state.threadId = createNewThreadId();
    state.messages = [];
    state.chatDraft = '';
    state.chatAttachments = [];
    clearPendingStream();
    renderWorkspaceSidebar();
    renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
    renderStatusSummary();
    showChatNotice(`새 스레드 생성: ${state.threadId}`, 'neutral');
    await persistActiveThreadId(state.threadId);
  });

  document.getElementById('threadList').addEventListener('click', async (event) => {
    const bulkButton = event.target.closest('[data-bulk-job-id]');
    if (bulkButton && currentWorkspaceMode() === 'bulk') {
      const jobId = String(bulkButton.dataset.bulkJobId || '').trim();
      if (!jobId) return;
      state.selectedBulkQueryRunId = jobId;
      await syncBulkQueryState({ preferredJobId: jobId });
      renderWorkspaceSidebar();
      return;
    }
    const button = event.target.closest('[data-thread-id]');
    if (!button || currentWorkspaceMode() === 'bulk') return;
    const nextThreadId = String(button.dataset.threadId || '').trim();
    if (!nextThreadId || nextThreadId === state.threadId) return;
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
  document.getElementById('threadSearch').addEventListener('input', (event) => {
    if (currentWorkspaceMode() === 'bulk') {
      state.bulkRunQuery = event.target.value || '';
    } else {
      state.threadQuery = event.target.value || '';
    }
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
  document.querySelectorAll('[data-workspace-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextMode = button.dataset.workspaceMode === 'bulk' ? 'bulk' : 'chat';
      if (nextMode === currentWorkspaceMode()) return;
      if (nextMode !== 'bulk') {
        state.workspaceControlsExpanded = false;
      }
      state.workspaceMode = nextMode;
      syncWorkspaceSidebarMode();
      renderWorkspaceSidebar();
      renderWorkspaceConversation({ forceScrollToBottom: true, forceScrollFromAnyPosition: true });
      renderStatusSummary();
    });
  });
  document.getElementById('toggleWorkspaceChatControlsBtn').addEventListener('click', () => {
    state.workspaceChatControlsExpanded = !workspaceChatControlsExpanded();
    renderWorkspaceModeUi();
  });
  document.getElementById('toggleWorkspaceBulkControlsBtn').addEventListener('click', () => {
    state.workspaceControlsExpanded = !state.workspaceControlsExpanded;
    renderWorkspaceModeUi();
  });

  document.getElementById('sendChatBtn').addEventListener('click', () => {
    if (currentWorkspaceMode() === 'bulk') {
      if (activeBulkQueryJob()) return;
      void startBulkQuery();
      return;
    }
    if (state.sending) {
      cancelActiveChat();
      return;
    }
    sendChat();
  });
  document.getElementById('attachChatImageBtn')?.addEventListener('click', () => {
    if (state.sending || currentWorkspaceMode() === 'bulk') return;
    document.getElementById('chatImageInput')?.click();
  });
  document.getElementById('chatImageInput')?.addEventListener('change', (event) => {
    const files = event.target?.files;
    void addChatImageFiles(files);
    if (event.target) event.target.value = '';
  });
  document.getElementById('chatAttachmentPreview')?.addEventListener('click', (event) => {
    const removeButton = event.target.closest('[data-chat-attachment-remove]');
    if (!removeButton) return;
    removeChatAttachment(removeButton.dataset.chatAttachmentRemove);
  });
  document.getElementById('clearChatPromptBtn').addEventListener('click', () => {
    const promptEl = workspacePromptElement();
    if (!promptEl) return;
    setActiveWorkspacePromptValue('');
    if (currentWorkspaceMode() === 'chat') {
      state.chatAttachments = [];
      renderChatAttachmentPreview();
    }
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
      event.preventDefault();
      if (currentWorkspaceMode() === 'bulk') {
        if (activeBulkQueryJob()) return;
        void startBulkQuery();
        return;
      }
      if (state.sending) return;
      sendChat();
    }
  });
  document.getElementById('chatPrompt')?.addEventListener('paste', (event) => {
    if (currentWorkspaceMode() !== 'chat' || state.sending) return;
    const files = Array.from(event.clipboardData?.files || []).filter((file) => normalizeChatImageMime(file.type));
    if (!files.length) return;
    event.preventDefault();
    void addChatImageFiles(files);
  });
  document.getElementById('chatMessages').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  document.getElementById('view-workspace').addEventListener('scroll', () => {
    rememberWorkspaceChatScroll(workspaceChatScrollElement());
  }, { passive: true });
  window.addEventListener('resize', () => {
    renderWorkspaceModeUi();
    resizeWorkspacePrompt();
  });
  window.addEventListener('chat:citation-click', (event) => {
    void handleChatCitationClick(event);
  });
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.addEventListener('click', () => applySessionPreset(button.dataset.sessionPreset));
  });

  const knowledgeView = document.getElementById('view-knowledge');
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
    const wikiFieldMap = {
      wikiRawSearch: 'wikiRawSearch',
      wikiDocSearch: 'wikiDocSearch',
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
      const restoreSearchFocus = ['wikiRawSearch', 'wikiDocSearch'].includes(wikiStateKey)
        ? {
            id: event.target.id,
            start: Number(event.target.selectionStart || 0),
            end: Number(event.target.selectionEnd || event.target.selectionStart || 0)
          }
        : null;
      state[wikiStateKey] = event.target.value || '';
      if (['wikiRawSearch', 'wikiDocSearch', 'wikiSearchScope', 'wikiCategoryFilter', 'wikiSourceFilter', 'wikiSortMode'].includes(wikiStateKey)) {
        renderKnowledgeWorkbench();
        if (restoreSearchFocus) restoreInputFocusAfterRender(restoreSearchFocus.id, restoreSearchFocus);
      }
      return;
    }
  });

  knowledgeView.addEventListener('change', (event) => {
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
    const select = event.target.closest('[data-wiki-linked-page-select]');
    if (!select) return;
    const wikiPath = String(select.value || '').trim();
    if (!wikiPath) return;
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
    }, '폴더로 이동했습니다.');
  });

  knowledgeView.addEventListener('keydown', (event) => {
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
    const wikiRefreshButton = event.target.closest('[data-wiki-refresh]');
    if (wikiRefreshButton) {
      void runWikiAction(async () => ({ ok: true, ...(await refreshWikiState()) }), 'LLM Wiki 상태를 새로고침했습니다.');
      return;
    }

    const wikiJobCancelButton = event.target.closest('[data-job-cancel]');
    if (wikiJobCancelButton) {
      void cancelSelectedJob(wikiJobCancelButton.dataset.jobCancel || '');
      return;
    }

    const knowledgeAnalysisRunButton = event.target.closest('[data-knowledge-analysis-run]');
    if (knowledgeAnalysisRunButton) {
      void startKnowledgeAnalysisFromKnowledge(
        knowledgeAnalysisRunButton.dataset.knowledgeAnalysisRun || 'all',
        knowledgeAnalysisRunButton.dataset.analysisLayer || knowledgeAnalysisSourceLayerForTab()
      );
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

    const wikiTreeToggleButton = event.target.closest('[data-wiki-toggle-tree]');
    if (wikiTreeToggleButton) {
      const key = wikiTreeToggleButton.dataset.wikiToggleTree || '';
      state.wikiTreeCollapsedPaths = {
        ...(state.wikiTreeCollapsedPaths || {}),
        [key]: !Boolean(state.wikiTreeCollapsedPaths?.[key])
      };
      renderKnowledgeWorkbench();
      return;
    }

    const wikiAddFolderButton = event.target.closest('[data-wiki-add-folder]');
    if (wikiAddFolderButton) {
      const parentPath = wikiAddFolderButton.dataset.wikiAddFolder || wikiAddFolderButton.dataset.wikiFolderLayer || 'wiki';
      const layer = wikiAddFolderButton.dataset.wikiFolderLayer || (String(parentPath).startsWith('raw') ? 'raw' : 'wiki');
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
      openWikiFolderDraft('rename', { layer, parentPath: parent || layer, path: pathValue, name });
      renderKnowledgeWorkbench();
      focusWikiFolderDraftName();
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

    const wikiDeleteFolderButton = event.target.closest('[data-wiki-delete-folder]');
    if (wikiDeleteFolderButton) {
      const pathValue = wikiDeleteFolderButton.dataset.wikiDeleteFolder || '';
      const layer = wikiDeleteFolderButton.dataset.wikiFolderLayer || (pathValue.startsWith('raw/') ? 'raw' : 'wiki');
      if (!pathValue || pathValue === 'raw' || pathValue === 'wiki') return;
      if (!window.confirm('빈 폴더만 삭제할 수 있습니다. 삭제할까요?')) return;
      void runWikiAction(
        () => window.appApi.wikiDeleteFolder({ layer, path: pathValue }),
        '폴더를 삭제했습니다.'
      );
      return;
    }

    const wikiOpenSourceButton = event.target.closest('[data-wiki-open-source]');
    if (wikiOpenSourceButton) {
      const rawPath = wikiOpenSourceButton.dataset.wikiOpenSource || '';
      if (!rawPath) return;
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
      state.wikiSelectedPath = wikiSelectDocButton.dataset.wikiSelectDoc || '';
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
      state.knowledgeTab = 'raw';
      state.wikiEditorMode = 'createRaw';
      state.wikiEditingPath = '';
      state.wikiCreateDraft = null;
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
      const raw = wikiDocByPath(rawPath);
      if (!raw || raw.layer !== 'raw') {
        showIngestNotice('Wiki로 추가할 원본을 찾을 수 없습니다.', 'warning');
        return;
      }
      const draft = wikiDirectCreateDraftFromSource(raw);
      void runWikiAction(async () => {
        const existing = wikiDocByPath(draft.path);
        const payload = {
          layer: 'wiki',
          type: draft.type || wikiTypeFromPath(draft.path),
          path: draft.path,
          category: draft.category || draft.type || 'source_summary',
          sortOrder: draft.sort_order,
          title: draft.title,
          summary: draft.summary,
          tags: draft.tags,
          bodyMarkdown: draft.body_markdown,
          sourcePath: raw.path,
          sourceRevision: raw.source_revision || raw.sourceRevision || 1,
          sourceHash: raw.content_hash || raw.contentHash || ''
        };
        const out = existing?.layer === 'wiki'
          ? await window.appApi.wikiUpdateDoc(payload)
          : await window.appApi.wikiCreateDoc(payload);
        resetToRawSourceDetail(rawPath);
        return out;
      }, '원본 내용을 Wiki로 추가했습니다.');
      return;
    }

    const wikiEditDocButton = event.target.closest('[data-wiki-edit-doc]');
    if (wikiEditDocButton) {
      const docPath = wikiEditDocButton.dataset.wikiEditDoc || '';
      state.wikiSelectedPath = docPath;
      state.wikiEditorMode = 'edit';
      state.wikiEditingPath = docPath;
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      void loadWikiDocDetail(docPath)
        .catch(() => null)
        .then(() => renderKnowledgeWorkbench());
      return;
    }

    const wikiCancelEditButton = event.target.closest('[data-wiki-cancel-edit]');
    if (wikiCancelEditButton) {
      clearWikiEditorMode();
      renderKnowledgeWorkbench();
      return;
    }

    const wikiCreateRawButton = event.target.closest('[data-wiki-create-raw]');
    if (wikiCreateRawButton) {
      void runWikiAction(async () => {
        const payload = wikiDetailFormPayload();
        const out = await window.appApi.wikiAddRawSource({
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

    const wikiSaveSourceBodyButton = event.target.closest('[data-wiki-save-source-body]');
    if (wikiSaveSourceBodyButton) {
      const rawPath = wikiSaveSourceBodyButton.dataset.wikiSaveSourceBody || '';
      const editor = Array.from(document.querySelectorAll('[data-wiki-source-body]'))
        .find((node) => String(node.dataset.wikiSourceBody || '') === String(rawPath));
      void runWikiAction(async () => {
        const doc = wikiDocByPath(rawPath);
        if (!doc || doc.layer !== 'raw' || !editor) {
          throw new Error('저장할 원본을 찾을 수 없습니다.');
        }
        const out = await window.appApi.wikiReplaceRawSource({
          path: rawPath,
          title: doc.title || wikiSourceDisplayTitle(doc),
          summary: doc.summary || '',
          tags: Array.isArray(doc.tags) ? doc.tags : [],
          bodyMarkdown: editor.value || ''
        });
        if (out?.path) {
          state.wikiSelectedPath = out.path;
          clearWikiEditorMode();
        }
        return out;
      }, (out) => (out?.status === 'split_required' ? '' : '원본을 저장했습니다.'));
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
          out = await window.appApi.wikiReplaceRawSource({
            path: docPath,
            title: payload.title,
            summary: payload.summary,
            tags: payload.tags,
            bodyMarkdown: payload.bodyMarkdown
          });
        } else {
          const nextPath = payload.path || docPath;
          let targetPath = docPath;
          if (nextPath && nextPath !== docPath) {
            const moved = await window.appApi.wikiMoveDoc({
              path: docPath,
              newPath: nextPath,
              title: payload.title,
              type: payload.type || wikiTypeFromPath(nextPath),
              category: payload.category || 'uncategorized',
              sortOrder: payload.sortOrder
            });
            targetPath = moved?.path || nextPath;
          }
          out = await window.appApi.wikiUpdateDoc({
            path: targetPath,
            title: payload.title,
            type: payload.type || wikiTypeFromPath(targetPath),
            category: payload.category || 'uncategorized',
            sortOrder: payload.sortOrder,
            summary: payload.summary,
            tags: payload.tags,
            bodyMarkdown: payload.bodyMarkdown,
            status: 'active'
          });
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

    const wikiMaterializeButton = event.target.closest('[data-wiki-materialize]');
    if (wikiMaterializeButton) {
      const docPath = wikiMaterializeButton.dataset.wikiMaterialize || '';
      if (!docPath || state.wikiMaterializingPath) return;
      void withUiBusy(async () => {
        resetToRawSourceDetail(docPath);
        const streamRequestId = `wiki-materialize-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        state.wikiMaterializingPath = docPath;
        state.wikiMaterializeStreamRequestId = streamRequestId;
        state.wikiMaterializeStreamDrafts = {
          ...(state.wikiMaterializeStreamDrafts || {}),
          [docPath]: {
            streamRequestId,
            content: '',
            reasoning: '',
            startedAt: Date.now()
          }
        };
        showIngestNotice('LLM으로 정리 중입니다. 완료되면 오른쪽에 편집 가능한 정리본이 표시됩니다.', 'warning');
        renderKnowledgeWorkbench();
        try {
          const out = await window.appApi.wikiMaterializeRawSource({ path: docPath, streamRequestId });
          setInfo('ingestResult', out);
          if (out?.document) {
            state.wikiMaterializedDocs = {
              ...(state.wikiMaterializedDocs || {}),
              [docPath]: out
            };
            delete state.wikiMaterializeStreamDrafts?.[docPath];
            showIngestNotice('LLM 정리본을 생성했습니다. 오른쪽에서 수정한 뒤 Wiki로 저장하세요.', 'good');
          }
        } catch (err) {
          showIngestNotice(friendlyWikiErrorMessage(err), 'danger');
          setInfo('ingestResult', `오류: ${err.message}`);
        } finally {
          state.wikiMaterializingPath = '';
          if (state.wikiMaterializeStreamRequestId === streamRequestId) {
            state.wikiMaterializeStreamRequestId = '';
          }
          renderKnowledgeSummary();
          renderKnowledgeWorkbench();
        }
      });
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
          type: wikiTypeFromPath(doc.targetPath),
          category: wikiTypeFromPath(doc.targetPath),
          summary: doc.summary,
          tags: doc.tags,
          bodyMarkdown: doc.bodyMarkdown,
          status: 'active',
          sourcePath: rawPath,
          sourceRevision: materialized?.document?.sourceRevision || 1,
          sourceHash: materialized?.document?.sourceHash || ''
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
      state.knowledgeTab = tabButton.dataset.knowledgeTab || 'raw';
      clearWikiEditorMode();
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      return;
    }

    const mobileBackButton = event.target.closest('[data-knowledge-mobile-back]');
    if (mobileBackButton) {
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

  const workspaceView = document.getElementById('view-workspace');
  workspaceView.addEventListener('input', (event) => {
    if (event.target.id === 'bulkQuerySourceSearch') {
      const cursor = Number(event.target.selectionStart || 0);
      state.bulkQuerySourceSearch = event.target.value || '';
      renderBulkQueryPickerModal({ preserveScroll: false });
      const input = document.getElementById('bulkQuerySourceSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(cursor, cursor);
      }
    }
  });

  workspaceView.addEventListener('change', (event) => {
    if (event.target.id === 'bulkQueryScope') {
      state.bulkQueryScope = event.target.value || 'selected_sources';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      return;
    }
    if (event.target.id === 'bulkQuerySourceLayer') {
      state.bulkQuerySourceLayer = normalizeBulkQuerySourceLayer(event.target.value);
      syncBulkQueryDocSources();
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal({ preserveScroll: false });
      renderSidebarSummary();
      return;
    }
    if (event.target.id === 'bulkQuerySourceTypeFilter') {
      state.bulkQuerySourceTypeFilter = event.target.value || 'all';
      renderBulkQueryPickerModal({ preserveScroll: false });
      return;
    }
    if (event.target.id === 'bulkQueryTagFilter') {
      state.bulkQueryTagFilter = event.target.value || 'all';
      renderBulkQueryPickerModal({ preserveScroll: false });
    }
  });

  workspaceView.addEventListener('click', (event) => {
    const bulkPromptSuggestion = event.target.closest('[data-bulk-prompt-suggestion]');
    if (bulkPromptSuggestion) {
      const value = bulkPromptSuggestion.dataset.bulkPromptSuggestion || '';
      const input = workspacePromptElement();
      state.bulkQueryText = value;
      if (input) {
        input.value = value;
        resizeWorkspacePrompt();
        input.focus();
        input.setSelectionRange(value.length, value.length);
      }
      return;
    }

    const bulkOpenPickerButton = event.target.closest('[data-bulk-open-picker]');
    if (bulkOpenPickerButton) {
      state.bulkQueryPickerOpen = true;
      renderBulkQueryPickerModal({ preserveScroll: false });
      const input = document.getElementById('bulkQuerySourceSearch');
      if (input) input.focus();
      return;
    }

    const bulkPickerCloseButton = event.target.closest('[data-bulk-picker-close]');
    if (bulkPickerCloseButton) {
      const reason = String(bulkPickerCloseButton.dataset.bulkPickerClose || '').trim();
      if (!(reason === 'backdrop' && event.target !== bulkPickerCloseButton)) {
        state.bulkQueryPickerOpen = false;
        renderBulkQueryPickerModal();
        return;
      }
    }

    const bulkRemoveSourceButton = event.target.closest('[data-bulk-remove-source]');
    if (bulkRemoveSourceButton) {
      const sourceUri = String(bulkRemoveSourceButton.dataset.bulkRemoveSource || '').trim();
      state.bulkQuerySelectedSources = [...selectedBulkQuerySourceSet()].filter((value) => value !== sourceUri);
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkCancelButton = event.target.closest('[data-bulk-cancel-job]');
    if (bulkCancelButton) {
      const jobId = bulkCancelButton.dataset.bulkCancelJob || '';
      if (jobId) {
        void cancelSelectedJob(jobId);
      }
      return;
    }

    const bulkSelectGroupButton = event.target.closest('[data-bulk-select-group]');
    if (bulkSelectGroupButton) {
      const kind = String(bulkSelectGroupButton.dataset.bulkSelectGroup || '').trim();
      const key = String(bulkSelectGroupButton.dataset.bulkGroupKey || '').trim();
      const groupRows = bulkQueryRowsForGroup(kind, key);
      const next = selectedBulkQuerySourceSet();
      groupRows.forEach((row) => {
        const sourceUri = String(row?.source_uri || '').trim();
        if (sourceUri) next.add(sourceUri);
      });
      state.bulkQuerySelectedSources = [...next];
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkClearGroupButton = event.target.closest('[data-bulk-clear-group]');
    if (bulkClearGroupButton) {
      const kind = String(bulkClearGroupButton.dataset.bulkClearGroup || '').trim();
      const key = String(bulkClearGroupButton.dataset.bulkGroupKey || '').trim();
      const removeUris = new Set(
        bulkQueryRowsForGroup(kind, key)
          .map((row) => String(row?.source_uri || '').trim())
          .filter(Boolean)
      );
      state.bulkQuerySelectedSources = [...selectedBulkQuerySourceSet()].filter((sourceUri) => !removeUris.has(sourceUri));
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkSourceButton = event.target.closest('[data-bulk-source-uri]');
    if (bulkSourceButton) {
      const sourceUri = String(bulkSourceButton.dataset.bulkSourceUri || '').trim();
      const next = selectedBulkQuerySourceSet();
      if (next.has(sourceUri)) next.delete(sourceUri);
      else next.add(sourceUri);
      state.bulkQuerySelectedSources = [...next];
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkSelectAllButton = event.target.closest('[data-bulk-select-all]');
    if (bulkSelectAllButton) {
      const next = selectedBulkQuerySourceSet();
      filteredBulkQueryDocSources()
        .map((row) => String(row?.source_uri || '').trim())
        .filter(Boolean)
        .forEach((sourceUri) => next.add(sourceUri));
      state.bulkQuerySelectedSources = [...next];
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkClearVisibleButton = event.target.closest('[data-bulk-clear-visible]');
    if (bulkClearVisibleButton) {
      const removeUris = new Set(
        filteredBulkQueryDocSources()
          .map((row) => String(row?.source_uri || '').trim())
          .filter(Boolean)
      );
      state.bulkQuerySelectedSources = [...selectedBulkQuerySourceSet()].filter((sourceUri) => !removeUris.has(sourceUri));
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkClearButton = event.target.closest('[data-bulk-clear-selection]');
    if (bulkClearButton) {
      state.bulkQuerySelectedSources = [];
      state.bulkQueryDragSourceUri = '';
      state.bulkQueryDragOverSourceUri = '';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      renderBulkQueryPickerModal();
      return;
    }

    const bulkSaveButton = event.target.closest('[data-bulk-save-result]');
    if (bulkSaveButton) {
      const jobId = String(bulkSaveButton.dataset.bulkSaveResult || '').trim();
      if (!jobId) {
        showBulkQueryNotice('저장할 KB 생성 결과를 먼저 선택하세요.', 'warning');
        return;
      }
      void saveBulkQueryDerivedDoc(jobId);
      return;
    }

    const bulkCopyButton = event.target.closest('[data-bulk-copy-result]');
    if (bulkCopyButton) {
      const mode = String(bulkCopyButton.dataset.bulkCopyResult || 'markdown').trim();
      void copyBulkQueryResult(mode);
    }
  });

  workspaceView.addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-bulk-reorder-source]');
    if (!row) return;
    const sourceUri = String(row.dataset.bulkReorderSource || '').trim();
    if (!sourceUri) return;
    state.bulkQueryDragSourceUri = sourceUri;
    state.bulkQueryDragOverSourceUri = '';
    clearBulkQueryDragMarkers(workspaceView);
    row.classList.add('dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', sourceUri);
    }
  });

  workspaceView.addEventListener('dragover', (event) => {
    const row = event.target.closest('[data-bulk-reorder-source]');
    if (!row) return;
    const targetUri = String(row.dataset.bulkReorderSource || '').trim();
    if (!targetUri || !state.bulkQueryDragSourceUri || targetUri === state.bulkQueryDragSourceUri) return;
    event.preventDefault();
    if (state.bulkQueryDragOverSourceUri === targetUri) return;
    state.bulkQueryDragOverSourceUri = targetUri;
    clearBulkQueryDragMarkers(workspaceView);
    const dragging = [...workspaceView.querySelectorAll('[data-bulk-reorder-source]')].find(
      (node) => String(node.dataset.bulkReorderSource || '').trim() === state.bulkQueryDragSourceUri
    );
    if (dragging) dragging.classList.add('dragging');
    row.classList.add('drag-target');
  });

  workspaceView.addEventListener('drop', (event) => {
    const row = event.target.closest('[data-bulk-reorder-source]');
    if (!row) return;
    const targetUri = String(row.dataset.bulkReorderSource || '').trim();
    const sourceUri = String(state.bulkQueryDragSourceUri || '').trim();
    clearBulkQueryDragMarkers(workspaceView);
    state.bulkQueryDragOverSourceUri = '';
    if (!sourceUri || !targetUri || sourceUri === targetUri) {
      state.bulkQueryDragSourceUri = '';
      return;
    }
    event.preventDefault();
    const moved = moveBulkQuerySelectedSource(sourceUri, targetUri);
    state.bulkQueryDragSourceUri = '';
    if (!moved) return;
    renderBulkQuerySummary();
    renderBulkQuerySelectionPanel();
    renderWorkspaceConversation();
    renderBulkQueryPickerModal();
  });

  workspaceView.addEventListener('dragend', () => {
    state.bulkQueryDragSourceUri = '';
    state.bulkQueryDragOverSourceUri = '';
    clearBulkQueryDragMarkers(workspaceView);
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
  document.getElementById('view-admin').addEventListener('click', (event) => {
    const sectionButton = event.target.closest('[data-admin-section]');
    if (sectionButton) {
      state.adminSection = normalizeAdminSection(sectionButton.dataset.adminSection);
      renderAdminUi();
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
    const refreshSystemButton = event.target.closest('[data-admin-refresh-wiki-system]');
    if (refreshSystemButton) {
      refreshWikiState()
        .then(() => {
          renderAdminUi();
          showAdminNotice('Wiki 시스템 문서를 다시 읽었습니다.', 'neutral');
        })
        .catch((err) => showAdminNotice(`Wiki 시스템 문서 조회 실패: ${err.message}`, 'danger'));
      return;
    }
    const saveSchemaButton = event.target.closest('[data-admin-save-wiki-schema]');
    if (saveSchemaButton) {
      void saveAdminWikiSchema();
      return;
    }
    const rebuildVectorButton = event.target.closest('#adminRebuildVectorIndexBtn');
    if (rebuildVectorButton) {
      void rebuildAdminVectorIndex();
      return;
    }
    const retryVectorButton = event.target.closest('#adminRetryVectorSyncBtn');
    if (retryVectorButton) {
      void retryAdminVectorSync();
    }
  });
  [
    ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
    ['adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange'],
    ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange']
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
    'adminDocTopKDefault',
    'adminUpstreamTimeoutMs',
    'adminContextMaxCharsTotal',
    'adminContextDocsMaxChars',
    'adminWikiSemanticSearchEnabled',
    'adminWikiEmbeddingProvider',
    'adminWikiEmbeddingModel',
    'adminWikiEmbeddingDimensions',
    'adminWikiEmbeddingBaseUrl',
    'adminWikiEmbeddingTokenEnv',
    'adminWikiEmbeddingTimeoutMs',
    'adminWikiRerankEnabled',
    'adminWikiRerankModel',
    'adminWikiRerankCandidateLimit',
    'adminWikiRerankBatchSize',
    'adminWikiRerankMaxLength',
    'adminWikiRerankTimeoutMs',
    'adminWikiRerankScoreWeight',
    'adminWikiRerankAllowRemoteModels',
    'adminWikiRerankDtype',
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
  if (typeof window.appApi.getPromptResource !== 'function') return;
  try {
    const [prompt, historyRecent, historyFull] = await Promise.all([
      window.appApi.getPromptResource({ id: 'workspace/answer-policy.system.md' }),
      window.appApi.getPromptResource({ id: 'workspace/history-compaction-summary-recent.system.md' }),
      window.appApi.getPromptResource({ id: 'workspace/history-compaction-summary-full.system.md' })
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

async function bootstrap() {
  if (typeof window.appApi.onChatStream === 'function') {
    window.appApi.onChatStream(handleChatStream);
  }
  if (typeof window.appApi.onWikiMaterializeStream === 'function') {
    window.appApi.onWikiMaterializeStream(handleWikiMaterializeStream);
  }

  await loadPromptResources();

  try {
    state.configSnapshot = await window.appApi.getRuntimeConfig();
    applyInitialChatDefaults(state.configSnapshot.saved || state.configSnapshot.applied);
  } catch {
    // Allow renderer to bootstrap with hardcoded defaults if config IPC is unavailable.
  }

  renderViews();
  updateView();
  bindEvents();
  syncChatControls();
  syncConfigForm();

  await Promise.all([
    refreshConfig(),
    refreshStatus(),
    refreshHistory({ forceScrollToBottom: true }),
    refreshKbStats(),
    refreshJobs(),
    refreshTokenMeta(),
    refreshRuntimeModels(),
    refreshAdminModelCatalog(buildModelCatalogRequestFromForm())
  ]);

  if (jobsPollTimer) clearInterval(jobsPollTimer);
  jobsPollTimer = setInterval(() => {
    refreshJobs().catch(() => {});
  }, 2500);
}

bootstrap().catch((err) => {
  showAdminNotice(`초기화 실패: ${err.message}`, 'danger');
  showChatNotice(`초기화 실패: ${err.message}`, 'danger');
});
