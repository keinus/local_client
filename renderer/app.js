const VIEW_META = {
  workspace: { title: 'Workspace', desc: '대화, 세션 설정, 시스템 상태를 함께 보는 기본 작업 화면입니다.' },
  knowledge: { title: 'Knowledge', desc: '문서와 코드 KB를 일상적인 입력 흐름으로 수집하고 인덱싱합니다.' },
  operations: { title: 'Operations', desc: '백그라운드 작업, 히스토리, 진단 정보를 운영 관점에서 확인합니다.' },
  admin: { title: 'Admin', desc: '런타임 연결과 기본 정책을 관리합니다.' }
};

const MENU = [
  { key: 'workspace', label: 'Workspace', detail: '대화와 세션' },
  { key: 'knowledge', label: 'Knowledge', detail: '문서와 코드 수집' },
  { key: 'admin', label: 'Admin', detail: '런타임 설정' }
];

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'canceled']);
const DOC_INGEST_JOB_KINDS = new Set(['doc_ingest_text', 'doc_ingest_file', 'doc_ingest_url']);
const CODE_INDEX_JOB_KINDS = new Set(['code_index_repo']);
const DOC_INGEST_STATUS_LABELS = Object.freeze({
  queued: '대기 중',
  validating: '입력 확인',
  reading: '파일 읽는 중',
  downloading: '다운로드 중',
  chunking: '청크 분할',
  contextualizing: '컨텍스트 정리',
  embedding: '임베딩 생성',
  upserting: '인덱스 저장',
  completed: '완료',
  failed: '실패',
  canceled: '취소됨'
});
const CODE_INDEX_STATUS_LABELS = Object.freeze({
  queued: '대기 중',
  scanning: '파일 스캔',
  diffing: '변경 비교',
  hashing: '파일 해시',
  chunking: '청크 분할',
  upserting: '인덱스 저장',
  deleting: '삭제 정리',
  snapshot: '스냅샷 기록',
  completed: '완료',
  failed: '실패',
  canceled: '취소됨'
});
const BULK_QUERY_STATUS_LABELS = Object.freeze({
  queued: '대기 중',
  running: '실행 중',
  planning: '질의 계획',
  selecting_sources: '대상 선택',
  building_outline: '구조 생성',
  retrieving: '후보 정렬',
  reading: '문서 읽는 중',
  extracting: '항목 추출',
  formatting: '출력 정리',
  writing: '결과 저장',
  completed: '완료',
  failed: '실패',
  canceled: '취소됨'
});
const SESSION_PRESETS = {
  balanced: { ragEnabled: true, docTopK: 8, codeTopK: 8 },
  docs: { ragEnabled: true, docTopK: 12, codeTopK: 4 },
  code: { ragEnabled: true, docTopK: 4, codeTopK: 12 },
  fast: { ragEnabled: false, docTopK: 4, codeTopK: 4 }
};

const CHAT_HISTORY_COMPACTION = Object.freeze({
  preserveRecentMessages: 2,
  partialSummaryChars: 2600,
  fullSummaryChars: 1600,
  partialPerMessageChars: 280,
  fullPerMessageChars: 160
});

const LAST_ACTIVE_THREAD_STORAGE_KEY = 'local-rag:last-active-thread-id';
const BYTES_PER_MB = 1024 * 1024;
const SESSION_PRESET_LABELS = Object.freeze({
  balanced: 'Balanced',
  docs: 'Docs',
  code: 'Code',
  fast: 'Fast'
});
const BULK_OUTPUT_FORMAT_META = Object.freeze({
  markdown_table: {
    label: 'Markdown 표',
    detail: '표 형태로 정리해 바로 읽고 비교하기 좋습니다.'
  },
  markdown_list: {
    label: 'Markdown 목록',
    detail: '문단형 목록으로 정리해 보고서 본문에 붙이기 좋습니다.'
  },
  json: {
    label: 'JSON 데이터',
    detail: '후속 가공이나 자동 처리에 적합한 구조화 형식입니다.'
  }
});
const BULK_SCAN_UNIT_META = Object.freeze({
  auto: {
    label: '자동 스캔',
    detail: '문서 구조를 보고 가장 알맞은 단위를 자동 선택합니다.'
  },
  section: {
    label: '단락 기준',
    detail: '비교적 큰 문단 묶음 단위로 읽습니다.'
  },
  article: {
    label: '조문/항목 기준',
    detail: '법령 조문이나 번호 항목처럼 명시된 항목 단위로 읽습니다.'
  },
  heading: {
    label: '제목 기준',
    detail: '헤딩으로 구분된 섹션 단위로 읽습니다.'
  },
  chunk: {
    label: '작은 단위',
    detail: '가장 잘게 나뉜 단위까지 확인해 누락을 줄입니다.'
  }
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
const BULK_SAVE_MODE_META = Object.freeze({
  preview_only: {
    label: '미리보기만',
    detail: '결과를 현재 화면에서만 확인하고 저장하지 않습니다.'
  },
  derived_doc: {
    label: '파생 문서 저장',
    detail: '완성된 결과를 지식베이스 문서로 저장합니다.'
  }
});
const CODE_LANGUAGE_OPTIONS = Object.freeze([
  'text',
  'javascript',
  'typescript',
  'tsx',
  'jsx',
  'python',
  'go',
  'java',
  'kotlin',
  'rust',
  'c',
  'cpp',
  'csharp',
  'php',
  'ruby',
  'swift',
  'shell',
  'powershell',
  'json',
  'yaml',
  'toml',
  'sql',
  'html',
  'css',
  'markdown'
]);
const CODE_LANGUAGE_LABELS = Object.freeze({
  text: '일반 텍스트',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  tsx: 'TSX (React)',
  jsx: 'JSX (React)',
  python: 'Python',
  go: 'Go',
  java: 'Java',
  kotlin: 'Kotlin',
  rust: 'Rust',
  c: 'C',
  cpp: 'C++',
  csharp: 'C#',
  php: 'PHP',
  ruby: 'Ruby',
  swift: 'Swift',
  shell: 'Shell',
  powershell: 'PowerShell',
  json: 'JSON',
  yaml: 'YAML',
  toml: 'TOML',
  sql: 'SQL',
  html: 'HTML',
  css: 'CSS',
  markdown: 'Markdown'
});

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
  docTopK: 8,
  codeTopK: 8,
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
  status: null,
  kbStats: null,
  workspaceStatusExpanded: false,
  docSources: [],
  manualCodeEntries: [],
  indexedRepos: [],
  historyMeta: null,
  configSnapshot: null,
  tokenMeta: null,
  chatInitialized: false,
  historyInitialized: false,
  adminShowAdvanced: false,
  adminTokenVisible: false,
  threadQuery: '',
  jobFilter: 'all',
  workspaceMode: 'chat',
  workspaceControlsExpanded: false,
  workspaceChatControlsExpanded: false,
  workspaceSidebarMode: 'threads',
  chatDraft: '',
  knowledgeTab: 'docs',
  knowledgeDocSearch: '',
  knowledgeCodeSearch: '',
  analysisGoal: '',
  analysisResults: [],
  activeAnalysisJobId: '',
  activeAnalysisResult: null,
  lastAppliedAnalysisJobId: '',
  bulkQueryText: '국가연구개발혁신법 법령의 제NN조만 정리해서 마크다운 표로 만들어줘',
  bulkQueryOutputFormat: 'markdown_table',
  bulkQueryScanUnit: 'auto',
  bulkQueryScope: 'selected_sources',
  bulkQuerySaveMode: 'preview_only',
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
  activeDocIngestJobId: '',
  activeCodeIndexJobId: '',
  docComposerMode: 'text',
  codeComposerMode: 'manual',
  selectedDocSourceUri: '',
  selectedManualCodeEntryId: '',
  selectedRepoRoot: '',
  selectedCodeKind: 'manual',
  knowledgeModalOpen: false,
  knowledgeModalKind: 'docs',
  knowledgeMobilePane: 'list'
};

let jobsPollTimer = null;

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
      ragEnabled: state.ragEnabled,
      kbId: 'default',
      codeKbId: 'default'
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

function setInfo(id, value) {
  const el = document.getElementById(id);
  if (!el) return;
  if (typeof value === 'string') {
    el.textContent = value;
    return;
  }
  el.textContent = JSON.stringify(value, null, 2);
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

function bulkOptionMeta(map, value, fallbackLabel = '-') {
  return map[String(value || '').trim()] || { label: fallbackLabel, detail: '' };
}

function bulkOutputFormatMeta(value) {
  return bulkOptionMeta(BULK_OUTPUT_FORMAT_META, value, String(value || 'markdown_table'));
}

function bulkScanUnitMeta(value) {
  return bulkOptionMeta(BULK_SCAN_UNIT_META, value, String(value || 'auto'));
}

function bulkScopeMeta(value) {
  return bulkOptionMeta(BULK_SCOPE_META, value, String(value || 'selected_sources'));
}

function bulkSaveModeMeta(value) {
  return bulkOptionMeta(BULK_SAVE_MODE_META, value, String(value || 'preview_only'));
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
  const docTopK = syncWorkspaceRangePair('sessionDocTopK', 'sessionDocTopKRange', { min: 1, max: 50, fallback: 8 });
  const codeTopK = syncWorkspaceRangePair('sessionCodeTopK', 'sessionCodeTopKRange', { min: 1, max: 50, fallback: 8 });
  const presetKey = currentSessionPresetKey();
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || '사용자 설정';
  const modeText = state.ragEnabled ? `RAG ${state.stream ? '· Stream On' : '· Stream Off'}` : `대화 전용 ${state.stream ? '· Stream On' : '· Stream Off'}`;
  const summaryEl = document.getElementById('workspaceChatControlsNotice');
  if (!summaryEl) return;
  summaryEl.textContent = `${presetLabel} · ${modeText} · 문서 ${formatNumber(docTopK || 0)} / 코드 ${formatNumber(codeTopK || 0)}`;
  summaryEl.className = `pill ${state.ragEnabled ? 'good' : 'subtle'} workspace-runtime-summary-pill`;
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
  if (state.ragSearching) return '문서와 코드 컨텍스트를 찾고 있습니다.';
  if (state.sending) return state.stream ? '응답 토큰을 계속 수신하는 중입니다.' : '모델이 최종 응답을 작성하는 중입니다.';
  return '질문을 입력하면 현재 세션 설정으로 바로 전송됩니다.';
}

function currentThreadRecord() {
  return state.threads.find((row) => row.threadId === state.threadId) || null;
}

function currentThreadTitle() {
  if (!state.threadId || state.threadId === 'default') return '기본 대화';
  return state.threadId;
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
  const docTotal = totalKbChunks(state.kbStats?.doc);
  const codeTotal = totalKbChunks(state.kbStats?.code);
  const retrievalLabel = state.ragEnabled ? `문서 ${formatNumber(state.docTopK)} / 코드 ${formatNumber(state.codeTopK)}` : '대화 전용';
  const knowledgeLabel = `${formatNumber(docTotal + codeTotal)}개 자료 조각`;
  const suggestions = [
    chatSuggestionCardHtml(
      '프로젝트 요약',
      '현재 지식베이스와 코드 컨텍스트를 함께 보고 핵심만 빠르게 정리합니다.',
      '현재 지식베이스와 코드 컨텍스트를 참고해서 이 프로젝트의 목적, 주요 구성, 사용 흐름을 5줄로 요약해줘.'
    ),
    chatSuggestionCardHtml(
      '관련 코드 찾기',
      '진입점과 핵심 파일을 먼저 좁혀서 설명받을 수 있습니다.',
      '이 작업과 관련된 코드 흐름을 찾아서 주요 파일, 진입점, 호출 순서를 설명해줘.'
    ),
    chatSuggestionCardHtml(
      '문서 기준 질문',
      '문서에 있는 근거를 중심으로 설명을 시작합니다.',
      '지식베이스 문서를 기준으로 핵심 개념, 주의사항, 자주 놓치는 포인트를 정리해줘.'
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
  const outputMeta = bulkOutputFormatMeta(state.bulkQueryOutputFormat);
  const scanMeta = bulkScanUnitMeta(state.bulkQueryScanUnit);
  const scopeLabel = currentBulkQueryScopeUsesSelection()
    ? `선택 문서 ${formatNumber(selectedCount)}개`
    : `전체 문서 ${formatNumber(allDocCount)}개`;
  const suggestions = [
    bulkQuerySuggestionCardHtml(
      '조문 표 정리',
      '법령 문서에서 제N조 단위로 표를 만들어 전체 조문을 빠짐없이 정리합니다.',
      '국가연구개발혁신법 법령의 제NN조만 정리해서 마크다운 표로 만들어줘.'
    ),
    bulkQuerySuggestionCardHtml(
      '선택 문서 비교',
      '여러 문서를 순차 스캔해 문서별 공통점과 차이를 한 번에 정리합니다.',
      '선택한 문서들의 제NN조를 문서별로 비교해서 마크다운 표로 정리해줘.'
    ),
    bulkQuerySuggestionCardHtml(
      'JSON 추출',
      '후속 처리용으로 구조화된 결과를 JSON으로 바로 뽑습니다.',
      '선택한 문서의 조문을 article, title, summary 컬럼으로 JSON 형식으로 정리해줘.'
    )
  ].join('');

  return `
    <section class="chat-empty-state">
      <div class="chat-empty-copy-block">
        <span class="chat-empty-eyebrow">대량 조회</span>
        <h3 class="chat-empty-title">질의를 실행하면 결과가 채팅 타임라인처럼 쌓입니다.</h3>
        <p class="chat-empty-copy">일반 RAG처럼 일부 조각만 뽑지 않고, 선택한 문서를 순서대로 읽어 구조화 결과를 만듭니다.</p>
      </div>
      <div class="chat-empty-meta">
        <span class="chat-empty-chip">실행 범위 · ${esc(scopeLabel)}</span>
        <span class="chat-empty-chip">출력 · ${esc(outputMeta.label)}</span>
        <span class="chat-empty-chip">스캔 · ${esc(scanMeta.label)}</span>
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
    const query = String(activeJob?.payload?.query || state.bulkQueryText || '').trim() || '대량 조회';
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
      '- 선택한 문서를 순서대로 읽으며 결과 행을 누적하고 있습니다.'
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
    const query = String(result.query || '').trim() || String(state.bulkQueryText || '').trim() || '대량 조회';
    const headerBits = [
      `${bulkScopeMeta(result.scope).label}`,
      `문서 ${formatNumber(result?.stats?.source_count || result?.source_uris?.length || 0)}개`,
      `단위 ${formatNumber(result?.stats?.unit_count || 0)}개`,
      `결과 ${formatNumber(result?.stats?.accepted_rows || 0)}개`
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
        created_at: completedAt
      }
    ];
  }

  return [];
}

function renderBulkQueryConversation() {
  const box = document.getElementById('chatMessages');
  const label = document.getElementById('conversationThreadLabel');
  const statusStrip = document.getElementById('conversationStatusStrip');
  const textEl = workspacePromptElement();
  const outputEl = document.getElementById('bulkQueryOutputFormat');
  const scanEl = document.getElementById('bulkQueryScanUnit');
  const scopeEl = document.getElementById('bulkQueryScope');
  const saveEl = document.getElementById('bulkQuerySaveMode');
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
  const resultJson = bulkQueryResultJson(bulkResult);
  const preferredCopyMode =
    String(state.bulkQueryOutputFormat || '') === 'json' && resultJson
      ? 'json'
      : resultMarkdown
        ? 'markdown'
        : resultJson
          ? 'json'
          : 'markdown';
  const copyReady = preferredCopyMode === 'json' ? Boolean(resultJson) : Boolean(resultMarkdown || resultJson);
  const activeResultJobId = String(bulkResult?.job_id || '').trim();
  const busy = Boolean(bulkJob);
  const composerLabel = document.getElementById('workspaceComposerLabel');
  const outputMeta = bulkOutputFormatMeta(state.bulkQueryOutputFormat);
  const scanMeta = bulkScanUnitMeta(state.bulkQueryScanUnit);

  if (label) {
    if (bulkJob) {
      label.textContent = `${bulkQueryStatusLabel(bulkJob.status, bulkJob.phase)} · ${summarizeBulkQueryTarget(bulkJob)}`;
    } else if (bulkResult) {
      label.textContent = `${safeDateLabel(bulkResult.completed_at)} · 결과 ${formatNumber(bulkResult?.stats?.accepted_rows || 0)}개 · ${String(bulkResult.query || '').trim() || '대량 조회'}`;
    } else {
      label.textContent = currentBulkQueryScopeUsesSelection()
        ? `선택 문서 ${formatNumber(selectedCount)}개를 기준으로 질의를 실행합니다.`
        : `전체 문서 ${formatNumber(allDocCount)}개를 순차 스캔합니다.`;
    }
  }

  if (statusStrip) {
    statusStrip.innerHTML = [
      stagePillHtml('범위', currentBulkQueryScopeUsesSelection() ? `${formatNumber(selectedCount)}개 문서` : `${formatNumber(allDocCount)}개 문서`, currentBulkQueryScopeUsesSelection() && !selectedCount ? 'warning' : 'good'),
      stagePillHtml('출력', outputMeta.label, ''),
      stagePillHtml('스캔', scanMeta.label, ''),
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
      ? '대량 조회 작업이 실행 중입니다. 취소 버튼으로 현재 실행을 중단할 수 있습니다.'
      : '예: 국가연구개발혁신법 법령의 제NN조만 정리해서 마크다운 표로 만들어줘';
  }
  if (outputEl) {
    outputEl.value = String(state.bulkQueryOutputFormat || 'markdown_table');
    outputEl.disabled = busy;
  }
  if (scanEl) {
    scanEl.value = String(state.bulkQueryScanUnit || 'auto');
    scanEl.disabled = busy;
  }
  if (scopeEl) {
    scopeEl.value = String(state.bulkQueryScope || 'selected_sources');
    scopeEl.disabled = busy;
  }
  if (saveEl) {
    saveEl.value = String(state.bulkQuerySaveMode || 'preview_only');
    saveEl.disabled = busy;
  }
  if (metaEl) {
    metaEl.textContent = bulkJob
      ? `${formatJobProgress(bulkJob.progress) || summarizeJobStats(bulkJob.stats) || '문서를 순차 스캔 중입니다.'}`
      : bulkResult
        ? `결과 ${formatNumber(bulkResult?.stats?.accepted_rows || 0)}개 · 단위 ${formatNumber(bulkResult?.stats?.unit_count || 0)}개 · ${safeDateLabel(bulkResult.completed_at)}`
        : 'Enter 실행, Shift+Enter 줄바꿈';
  }
  if (sessionMetaEl) {
    sessionMetaEl.textContent = currentBulkQueryScopeUsesSelection()
      ? `선택 문서 ${formatNumber(selectedCount)}개 · 최근 실행 ${formatNumber((state.bulkQueryResults || []).length)}건`
      : `전체 문서 ${formatNumber(allDocCount)}개 · 최근 실행 ${formatNumber((state.bulkQueryResults || []).length)}건`;
  }
  if (clearBtn) clearBtn.disabled = busy;
  if (runBtn) runBtn.disabled = busy;
  if (copyBtn) {
    copyBtn.disabled = !copyReady;
    copyBtn.dataset.bulkCopyResult = preferredCopyMode;
    copyBtn.textContent = preferredCopyMode === 'json' ? 'JSON 복사' : '결과 복사';
    copyBtn.classList.toggle('hidden', false);
  }
  if (saveBtn) {
    saveBtn.disabled = !(activeResultJobId && !bulkResult?.saved_result_uri);
    saveBtn.dataset.bulkSaveResult = activeResultJobId;
    saveBtn.classList.toggle('hidden', false);
  }
  if (cancelBtn) {
    cancelBtn.disabled = !bulkJob;
    cancelBtn.dataset.bulkCancelJob = String(bulkJob?.job_id || '');
    cancelBtn.classList.toggle('hidden', false);
  }
  if (runBtn) {
    runBtn.textContent = '실행';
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
      emptyText: '대량 조회 결과가 아직 없습니다.'
    });
  } else {
    box.innerHTML = messages
      .map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const roleName = role === 'user' ? '나' : '대량 조회';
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

  window.requestAnimationFrame(() => {
    scrollScrollableToBottom(box, { smooth: !busy });
  });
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
          rag_enabled: state.ragEnabled,
          stream: state.stream,
          request_id: state.activeChatRequestId || undefined
        }
      }
    : {
        chat: {
          status: currentChatStatusLabel(),
          thread_id: state.threadId,
          rag_enabled: state.ragEnabled,
          stream: state.stream,
          request_id: state.activeChatRequestId || undefined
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
  const docTotal = totalKbChunks(state.kbStats?.doc);
  const codeTotal = totalKbChunks(state.kbStats?.code);
  const activeJobs = activeJobCount();
  const chatStatus = currentChatStatusLabel();
  const chatTone = chatStatusTone();
  const bulkOutput = bulkOutputFormatMeta(state.bulkQueryOutputFormat);
  const bulkScan = bulkScanUnitMeta(state.bulkQueryScanUnit);
  const bulkSave = bulkSaveModeMeta(state.bulkQuerySaveMode);
  const statusPills = bulkMode
    ? [
        workspaceStatusPillHtml('현재 상태', bulkStatus, bulkTone),
        workspaceStatusPillHtml('범위', currentBulkQueryScopeUsesSelection() ? '선택 문서' : '전체 문서', currentBulkQueryScopeUsesSelection() ? 'good' : 'muted'),
        workspaceStatusPillHtml('출력', bulkOutput.label, ''),
        workspaceStatusPillHtml('스캔', bulkScan.label, ''),
        workspaceStatusPillHtml('저장', bulkSave.label, '')
      ].join('')
    : [
        workspaceStatusPillHtml('현재 상태', chatStatus, chatTone),
        workspaceStatusPillHtml('모델', modelLabel, ''),
        workspaceStatusPillHtml('프리셋', presetLabel, ''),
        workspaceStatusPillHtml('RAG', state.ragEnabled ? '켜짐' : '꺼짐', state.ragEnabled ? 'good' : 'muted'),
        workspaceStatusPillHtml('스트림', state.stream ? '켜짐' : '꺼짐', state.stream ? 'good' : 'muted')
      ].join('');
  const signalCards = bulkMode
    ? [
        workspaceSignalCardHtml('연결 상태', upstreamReady ? '연결됨' : '설정 필요', providerHost, upstreamReady ? 'good' : 'warning'),
        workspaceSignalCardHtml('지식 자원', formatNumber(docTotal + codeTotal), `문서 ${formatNumber(docTotal)} / 코드 ${formatNumber(codeTotal)}`, ''),
        workspaceSignalCardHtml('실행', bulkRunId || '-', bulkResult ? `결과 ${formatNumber(bulkResult?.stats?.accepted_rows || 0)}개` : bulkJob ? formatJobProgress(bulkJob.progress) || '실행 중' : '선택 없음', bulkResult ? 'good' : bulkJob ? 'warning' : ''),
        workspaceSignalCardHtml('백그라운드 작업', formatNumber(activeJobs), activeJobs ? '백그라운드 작업 진행 중' : '활성 작업 없음', activeJobs ? 'warning' : 'good')
      ].join('')
    : [
        workspaceSignalCardHtml('연결 상태', upstreamReady ? '연결됨' : '설정 필요', providerHost, upstreamReady ? 'good' : 'warning'),
        workspaceSignalCardHtml('지식 자원', formatNumber(docTotal + codeTotal), `문서 ${formatNumber(docTotal)} / 코드 ${formatNumber(codeTotal)}`, ''),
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
        workspaceStatusPillHtml('검색 범위', state.ragEnabled ? `문서 ${state.docTopK} / 코드 ${state.codeTopK}` : '꺼짐', state.ragEnabled ? 'good' : 'muted')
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
                  ? (formatJobProgress(bulkJob.progress) || '선택한 문서를 순차 스캔하는 중입니다.')
                  : bulkResult
                    ? `결과 ${formatNumber(bulkResult?.stats?.accepted_rows || 0)}개 · ${safeDateLabel(bulkResult.completed_at)}`
                    : '문서를 선택하고 질의를 입력하면 같은 작업면에서 대량 조회를 실행합니다.')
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
  const content = output?.body?.choices?.[0]?.message?.content;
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
      const delta = parsed?.choices?.[0]?.delta?.content;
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
  return (Array.isArray(state.messages) ? state.messages : [])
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
  const intro = [
    preserveRecent
      ? 'Compressed summary of earlier turns in the same thread. The newest turns remain as raw messages below.'
      : 'Compressed summary of the earlier turns in the same thread.',
    'This summary was generated locally because the raw chat history exceeded the HTTP payload limit.',
    'Treat it as prior conversation context.'
  ].join('\n');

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

  const content = lines.length ? [intro, '', ...lines].join('\n') : intro;
  return { role: 'system', content: content.slice(0, maxChars) };
}

function buildChatAttempts(currentText) {
  const text = String(currentText || '').trim();
  const currentUser = { role: 'user', content: text };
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

function previewPositiveInt(raw, fallback, min = 1) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min) return fallback;
  return Math.floor(value);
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

function renderCodeLanguageSelect(id, value, className = '') {
  const current = String(value || 'text').trim() || 'text';
  const options = CODE_LANGUAGE_OPTIONS.includes(current) ? CODE_LANGUAGE_OPTIONS : [current, ...CODE_LANGUAGE_OPTIONS];
  return `
    <label class="field ${className}">
      <span>언어</span>
      <select id="${escAttr(id)}">
        ${options.map((option) => `<option value="${escAttr(option)}"${option === current ? ' selected' : ''}>${esc(codeLanguageDisplayLabel(option))}</option>`).join('')}
      </select>
    </label>
  `;
}

function escAttr(value) {
  return esc(value).replaceAll('`', '&#96;');
}

function docSourceTypeLabel(type) {
  if (type === 'paste') return '직접 입력';
  if (type === 'file') return '파일';
  if (type === 'url') return 'URL';
  return type || '문서';
}

function codeLanguageDisplayLabel(language) {
  const key = String(language || '').trim().toLowerCase();
  if (!key) return '일반 텍스트';
  return CODE_LANGUAGE_LABELS[key] || language;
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

function filteredDocSources() {
  const query = state.knowledgeDocSearch.trim().toLowerCase();
  const rows = Array.isArray(state.docSources) ? state.docSources : [];
  if (!query) return rows;
  return rows.filter((row) => {
    const haystack = [
      row.title,
      row.source_uri,
      row.preview_text,
      row.analysis_summary,
      ...(Array.isArray(row.tags) ? row.tags : []),
      ...(Array.isArray(row.analysis_tags) ? row.analysis_tags : []),
      ...(Array.isArray(row.analysis_topics) ? row.analysis_topics : []),
      ...(Array.isArray(row.analysis_entities) ? row.analysis_entities : [])
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
}

function filteredManualCodeEntries() {
  const query = state.knowledgeCodeSearch.trim().toLowerCase();
  const rows = Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries : [];
  if (!query) return rows;
  return rows.filter((row) => {
    const haystack = [row.path, row.language, row.symbols, row.preview_text, row.snippet].join(' ').toLowerCase();
    return haystack.includes(query);
  });
}

function filteredIndexedRepos() {
  const query = state.knowledgeCodeSearch.trim().toLowerCase();
  const rows = Array.isArray(state.indexedRepos) ? state.indexedRepos : [];
  if (!query) return rows;
  return rows.filter((row) => {
    const haystack = [row.repo_root, ...(Array.isArray(row.sample_files) ? row.sample_files : [])].join(' ').toLowerCase();
    return haystack.includes(query);
  });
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

function selectedDocSource() {
  return (Array.isArray(state.docSources) ? state.docSources : []).find(
    (row) => String(row.source_uri || '') === String(state.selectedDocSourceUri || '')
  ) || null;
}

function selectedManualCodeEntry() {
  return (Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries : []).find(
    (row) => String(row.entry_id || '') === String(state.selectedManualCodeEntryId || '')
  ) || null;
}

function selectedIndexedRepo() {
  return (Array.isArray(state.indexedRepos) ? state.indexedRepos : []).find(
    (row) => String(row.repo_root || '') === String(state.selectedRepoRoot || '')
  ) || null;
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
          <span class="knowledge-record-topline">
            <span class="knowledge-record-kicker">${esc(options.kicker || '')}</span>
            ${
              badges.length
                ? badges
                    .map((badge) => `<span class="knowledge-record-flag ${escAttr(String(badge?.tone || '').trim())}">${esc(badge?.label || '')}</span>`)
                    .join('')
                : ''
            }
          </span>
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

function reconcileKnowledgeSelection() {
  const docs = Array.isArray(state.docSources) ? state.docSources : [];
  if (!docs.some((row) => String(row.source_uri || '') === String(state.selectedDocSourceUri || ''))) {
    state.selectedDocSourceUri = docs[0]?.source_uri || '';
  }

  const manualEntries = Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries : [];
  if (!manualEntries.some((row) => String(row.entry_id || '') === String(state.selectedManualCodeEntryId || ''))) {
    state.selectedManualCodeEntryId = manualEntries[0]?.entry_id || '';
  }

  const repos = Array.isArray(state.indexedRepos) ? state.indexedRepos : [];
  if (!repos.some((row) => String(row.repo_root || '') === String(state.selectedRepoRoot || ''))) {
    state.selectedRepoRoot = repos[0]?.repo_root || '';
  }

  if (state.selectedCodeKind === 'manual' && !state.selectedManualCodeEntryId && state.selectedRepoRoot) {
    state.selectedCodeKind = 'repo';
  }
  if (state.selectedCodeKind === 'repo' && !state.selectedRepoRoot && state.selectedManualCodeEntryId) {
    state.selectedCodeKind = 'manual';
  }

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
  state.ragEnabled = Boolean(config?.rag?.enabledDefault ?? true);
  state.docTopK = Number(config?.rag?.docTopKDefault || 8);
  state.codeTopK = Number(config?.rag?.codeTopKDefault || 8);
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

function isDocIngestJob(job) {
  return DOC_INGEST_JOB_KINDS.has(String(job?.kind || ''));
}

function activeDocIngestJob() {
  const rows = Array.isArray(state.jobs) ? state.jobs : [];
  const preferredId = String(state.activeDocIngestJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => isDocIngestJob(job) && !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function isCodeIndexJob(job) {
  return CODE_INDEX_JOB_KINDS.has(String(job?.kind || ''));
}

function activeCodeIndexJob() {
  const rows = Array.isArray(state.jobs) ? state.jobs : [];
  const preferredId = String(state.activeCodeIndexJobId || '').trim();
  if (preferredId) {
    const preferred = rows.find((job) => String(job?.job_id || '') === preferredId);
    if (preferred && !TERMINAL_JOB_STATUSES.has(String(preferred.status || ''))) {
      return preferred;
    }
  }
  return rows.find((job) => isCodeIndexJob(job) && !TERMINAL_JOB_STATUSES.has(String(job.status || ''))) || null;
}

function docIngestStatusLabel(status) {
  const key = String(status || 'queued').trim().toLowerCase();
  return DOC_INGEST_STATUS_LABELS[key] || key || '대기 중';
}

function codeIndexStatusLabel(status) {
  const key = String(status || 'queued').trim().toLowerCase();
  return CODE_INDEX_STATUS_LABELS[key] || key || '대기 중';
}

function bulkQueryStatusLabel(status, phase = '') {
  const phaseKey = String(phase || '').trim().toLowerCase();
  const statusKey = String(status || 'queued').trim().toLowerCase();
  if (phaseKey && BULK_QUERY_STATUS_LABELS[phaseKey]) return BULK_QUERY_STATUS_LABELS[phaseKey];
  return BULK_QUERY_STATUS_LABELS[statusKey] || phaseKey || statusKey || '대기 중';
}

function docIngestKindLabel(job) {
  const kind = String(job?.kind || '').trim().toLowerCase();
  if (kind === 'doc_ingest_text') return 'Text';
  if (kind === 'doc_ingest_file') return 'File';
  if (kind === 'doc_ingest_url') return 'URL';
  return 'Doc';
}

function codeIndexKindLabel(job) {
  return Boolean(job?.payload?.fullReindex) ? 'Full Reindex' : 'Quick Index';
}

function summarizeBulkQueryTarget(job) {
  const payload = job?.payload && typeof job.payload === 'object' ? job.payload : {};
  const query = String(payload.query || '').trim();
  if (!query) return '대량 조회';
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

function summarizeDocIngestTarget(job) {
  const payload = job?.payload && typeof job.payload === 'object' ? job.payload : {};
  const title = String(payload.title || '').trim();
  const filePath = String(payload.filePath || '').trim();
  const url = String(payload.url || '').trim();
  if (title) return title;
  if (filePath) return filePath;
  if (url) return url;
  return '새 문서';
}

function summarizeCodeIndexTarget(job) {
  const payload = job?.payload && typeof job.payload === 'object' ? job.payload : {};
  return String(payload.repoRoot || payload.repo_root || '').trim() || 'repo';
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

function upsertTrackedJob(job) {
  if (!job || typeof job !== 'object') return;
  const rows = Array.isArray(state.jobs) ? [...state.jobs] : [];
  const jobId = String(job.job_id || '').trim();
  if (!jobId) return;
  const index = rows.findIndex((row) => String(row?.job_id || '') === jobId);
  if (index >= 0) rows[index] = job;
  else rows.unshift(job);
  state.jobs = rows
    .sort((a, b) => Number(b?.created_at || 0) - Number(a?.created_at || 0))
    .slice(0, 50);
}

function renderDocIngestActivityCard(job, options = {}) {
  if (!job) return '';
  const status = String(job.status || 'queued').trim() || 'queued';
  const live = !TERMINAL_JOB_STATUSES.has(status);
  const tone = live ? 'warning' : jobTone(status);
  const progressText = formatJobProgress(job.progress);
  const target = summarizeDocIngestTarget(job);
  const source =
    String(job?.payload?.filePath || '').trim() ||
    String(job?.payload?.url || '').trim() ||
    String(job?.payload?.sourceUri || '').trim() ||
    '';
  const history = recentJobHistory(job, options.compact ? 4 : 6);
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const resultText =
    result && Number.isFinite(Number(result.chunks || 0))
      ? `${formatNumber(result.chunks || 0)} child · ${formatNumber(result.parent_chunks || 0)} parent`
      : '';

  return `
    <section class="doc-ingest-activity ${tone} ${live ? 'live' : ''}">
      <div class="doc-ingest-activity-head">
        <div>
          <p class="eyebrow">DOC INGEST</p>
          <h3>${esc(live ? '문서 추가 진행 중' : '문서 추가 결과')}</h3>
          <p class="panel-copy doc-ingest-copy">${esc(`${docIngestKindLabel(job)} · ${target}`)}</p>
        </div>
        ${
          live
            ? `
              <div class="doc-ingest-live-pill">
                <span class="doc-ingest-spinner" aria-hidden="true"></span>
                <span>${esc(docIngestStatusLabel(status))}</span>
              </div>
            `
            : `<span class="pill ${tone}">${esc(docIngestStatusLabel(status))}</span>`
        }
      </div>
      <div class="knowledge-fact-strip doc-ingest-facts">
        <article class="knowledge-fact">
          <span>상태</span>
          <strong>${esc(docIngestStatusLabel(status))}</strong>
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
          : '<div class="doc-ingest-progress-line muted">단계 진행 상황을 기다리는 중입니다.</div>'
      }
      ${source ? `<div class="doc-ingest-source">${esc(source)}</div>` : ''}
      ${
        history.length
          ? `
            <div class="doc-ingest-log">
              ${history
                .map((row) => {
                  const rowStatus = String(row?.status || '').trim() || 'queued';
                  return `
                    <div class="doc-ingest-log-row">
                      <span class="doc-ingest-log-time">${esc(formatTime(row?.at || 0))}</span>
                      <span class="doc-ingest-log-text">${esc(docIngestStatusLabel(rowStatus))}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          : ''
      }
      ${resultText ? `<div class="doc-ingest-result-line">${esc(resultText)}</div>` : ''}
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
      ${
        live && options.showHint !== false
          ? '<p class="panel-copy doc-ingest-hint">창을 닫아도 작업은 백그라운드에서 계속됩니다.</p>'
          : ''
      }
    </section>
  `;
}

function renderCodeIndexActivityCard(job, options = {}) {
  if (!job) return '';
  const status = String(job.status || 'queued').trim() || 'queued';
  const live = !TERMINAL_JOB_STATUSES.has(status);
  const tone = live ? 'warning' : jobTone(status);
  const progressText = formatJobProgress(job.progress);
  const target = summarizeCodeIndexTarget(job);
  const history = recentJobHistory(job, options.compact ? 4 : 6);
  const result = job?.result && typeof job.result === 'object' ? job.result : null;
  const resultText =
    result && Number.isFinite(Number(result.files || 0))
      ? `${formatNumber(result.files || 0)} files · ${formatNumber(result.chunks || 0)} chunks`
      : '';

  return `
    <section class="doc-ingest-activity ${tone} ${live ? 'live' : ''}">
      <div class="doc-ingest-activity-head">
        <div>
          <p class="eyebrow">CODE INDEX</p>
          <h3>${esc(live ? '코드 인덱싱 진행 중' : '코드 인덱싱 결과')}</h3>
          <p class="panel-copy doc-ingest-copy">${esc(`${codeIndexKindLabel(job)} · ${target}`)}</p>
        </div>
        ${
          live
            ? `
              <div class="doc-ingest-live-pill">
                <span class="doc-ingest-spinner" aria-hidden="true"></span>
                <span>${esc(codeIndexStatusLabel(status))}</span>
              </div>
            `
            : `<span class="pill ${tone}">${esc(codeIndexStatusLabel(status))}</span>`
        }
      </div>
      <div class="knowledge-fact-strip doc-ingest-facts">
        <article class="knowledge-fact">
          <span>상태</span>
          <strong>${esc(codeIndexStatusLabel(status))}</strong>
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
          : '<div class="doc-ingest-progress-line muted">phase 로그를 수집하는 중입니다.</div>'
      }
      <div class="doc-ingest-source">${esc(target)}</div>
      ${
        history.length
          ? `
            <div class="doc-ingest-log">
              ${history
                .map((row) => {
                  const rowStatus = String(row?.status || '').trim() || 'queued';
                  return `
                    <div class="doc-ingest-log-row">
                      <span class="doc-ingest-log-time">${esc(formatTime(row?.at || 0))}</span>
                      <span class="doc-ingest-log-text">${esc(codeIndexStatusLabel(rowStatus))}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          : ''
      }
      ${resultText ? `<div class="doc-ingest-result-line">${esc(resultText)}</div>` : ''}
      ${job.error ? `<div class="job-error">${esc(job.error)}</div>` : ''}
      ${
        live && options.showHint !== false
          ? '<p class="panel-copy doc-ingest-hint">레포 인덱싱 중에는 같은 KB에 대한 다른 repo 인덱싱은 대기시켜 주세요.</p>'
          : ''
      }
    </section>
  `;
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
    result && Number.isFinite(Number(result?.stats?.accepted_rows || 0))
      ? `결과 ${formatNumber(result.stats.accepted_rows || 0)}개 · 단위 ${formatNumber(result.stats.unit_count || 0)}개`
      : '';

  return `
    <section class="doc-ingest-activity ${tone} ${live ? 'live' : ''}">
      <div class="doc-ingest-activity-head">
        <div>
          <p class="eyebrow">대량 조회</p>
          <h3>${esc(live ? '대량 조회 진행 중' : '대량 조회 결과')}</h3>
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

function renderDocIngestFeedback() {
  const host = document.getElementById('ingestActivityPanel');
  if (!host) return;
  const cards = [activeDocIngestJob(), activeCodeIndexJob()]
    .filter(Boolean)
    .map((job) => {
      if (isDocIngestJob(job)) return renderDocIngestActivityCard(job, { compact: true });
      return renderCodeIndexActivityCard(job, { compact: true });
    })
    .filter(Boolean);
  if (!cards.length) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  host.hidden = false;
  host.innerHTML = cards.join('');
}

async function waitForTrackedJob(jobId, options = {}) {
  const intervalMs = Math.max(250, Number(options.intervalMs || 600));
  const timeoutMs = Math.max(intervalMs, Number(options.timeoutMs || 10 * 60 * 1000));
  const startedAt = Date.now();
  let signature = '';

  while (Date.now() - startedAt < timeoutMs) {
    const row = await window.appApi.getJob({ jobId });
    if (row && typeof row === 'object') {
      upsertTrackedJob(row);
      const nextSignature = JSON.stringify([
        row.status || '',
        row.phase || '',
        row.updated_at || 0,
        row.error || '',
        row.result?.chunks || 0,
        row.result?.parent_chunks || 0
      ]);
      if (nextSignature !== signature) {
        signature = nextSignature;
        renderDocIngestFeedback();
        renderJobs();
        renderOpsSummary();
        setInfo('jobsRaw', state.jobs);
        if (state.knowledgeModalOpen) {
          renderKnowledgeModal();
        }
      }
      if (TERMINAL_JOB_STATUSES.has(String(row.status || ''))) {
        return row;
      }
    }
    await sleep(intervalMs);
  }

  throw new Error(`job_timeout:${jobId}`);
}

function summarizeJobStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const order = [
    ['source_count', 'sources'],
    ['unit_count', 'units'],
    ['read_units', 'read'],
    ['accepted_units', 'accepted'],
    ['accepted_rows', 'rows'],
    ['read_groups', 'groups'],
    ['retrieved_groups', 'retrieved'],
    ['followups', 'followups'],
    ['failed_sources', 'failed'],
    ['subqueries', 'queries']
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

function latestAnalysisUpdatedAt() {
  const rows = Array.isArray(state.analysisResults) ? state.analysisResults : [];
  return rows[0]?.updated_at || '';
}

function activeAnalysisNotice() {
  const activeJob = activeAnalysisJob();
  if (activeJob) {
    const phase = String(activeJob.phase || activeJob.status || 'running').trim() || 'running';
    const progress = formatJobProgress(activeJob.progress);
    const currentSource = String(activeJob.meta?.current_source_uri || activeJob.meta?.last_trace?.source_uri || '').trim();
    return {
      tone: 'warning',
      text: [
        `지식 정리 작업 진행 중 · ${phase}`,
        progress || '',
        currentSource ? `current ${currentSource}` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    };
  }

  const result = state.activeAnalysisResult;
  if (result && typeof result === 'object') {
    return {
      tone: 'good',
      text: [
        `마지막 정리 완료 ${safeDateLabel(result.completed_at)}`,
        Number.isFinite(Number(result?.stats?.read_count)) ? `${formatNumber(result.stats.read_count)}개 source 분석` : '',
        Array.isArray(result?.duplicates) ? `중복군 ${formatNumber(result.duplicates.length)}개` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    };
  }

  return {
    tone: 'neutral',
    text: '아직 실행된 지식 정리 작업이 없습니다.'
  };
}

function currentSessionPresetKey() {
  return Object.entries(SESSION_PRESETS).find(([, preset]) => {
    return (
      Boolean(preset.ragEnabled) === Boolean(state.ragEnabled) &&
      Number(preset.docTopK) === Number(state.docTopK) &&
      Number(preset.codeTopK) === Number(state.codeTopK)
    );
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
    contextWindow: Number.isFinite(Number(modelMeta.contextWindow)) ? Number(modelMeta.contextWindow) : null,
    maxOutputTokens: Number.isFinite(Number(modelMeta.maxOutputTokens)) ? Number(modelMeta.maxOutputTokens) : null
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
    contextWindow: Number.isFinite(Number(row.contextWindow)) ? Number(row.contextWindow) : null,
    maxOutputTokens: Number.isFinite(Number(row.maxOutputTokens)) ? Number(row.maxOutputTokens) : null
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
    const preview = latestThreadPreview(row.messages).toLowerCase();
    return row.threadId.toLowerCase().includes(query) || preview.includes(query);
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
    acceptedRows: Number(row?.accepted_rows || 0),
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
        acceptedRows: Number(activeJob?.stats?.accepted_rows || 0),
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
  const nextView = view === 'bulkQuery' ? 'workspace' : view;
  state.view = Object.prototype.hasOwnProperty.call(VIEW_META, nextView) ? nextView : 'workspace';
  document.body.classList.remove('nav-open');
  updateView();
}

function applySessionPreset(presetKey) {
  const preset = SESSION_PRESETS[presetKey];
  if (!preset) return;
  state.ragEnabled = preset.ragEnabled;
  state.docTopK = preset.docTopK;
  state.codeTopK = preset.codeTopK;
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
  const showAdvancedToggle = document.getElementById('adminShowAdvanced');
  if (showAdvancedToggle) {
    showAdvancedToggle.checked = Boolean(state.adminShowAdvanced);
  }

  const advancedZone = document.getElementById('adminAdvancedSections');
  if (advancedZone) {
    advancedZone.classList.toggle('hidden', !state.adminShowAdvanced);
  }

  const advancedSummary = document.getElementById('adminAdvancedSummary');
  if (advancedSummary) {
    advancedSummary.textContent = state.adminShowAdvanced ? '고급 설정이 표시되는 중입니다.' : '고급 설정은 숨겨져 있습니다.';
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

  const docTopK = syncAdminRangePair('adminDocTopKDefault', 'adminDocTopKDefaultRange', { min: 1, max: 20, fallback: 8 });
  const codeTopK = syncAdminRangePair('adminCodeTopKDefault', 'adminCodeTopKDefaultRange', { min: 1, max: 20, fallback: 8 });
  const totalChars = syncAdminRangePair('adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange', {
    min: 4000,
    max: 48000,
    step: 1000,
    fallback: 24000
  });
  const docChars = syncAdminRangePair('adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange', {
    min: 2000,
    max: 32000,
    step: 1000,
    fallback: 14000
  });
  const codeChars = syncAdminRangePair('adminContextCodeMaxChars', 'adminContextCodeMaxCharsRange', {
    min: 2000,
    max: 32000,
    step: 1000,
    fallback: 10000
  });

  setInfo('adminDocTopKDefaultHint', `현재 ${formatNumber(docTopK || 0)}개 문서 후보를 기본으로 읽습니다.`);
  setInfo('adminCodeTopKDefaultHint', `현재 ${formatNumber(codeTopK || 0)}개 코드 후보를 기본으로 읽습니다.`);
  setInfo('adminContextMaxCharsTotalHint', `현재 총 예산 ${formatCharsCompact(totalChars)}입니다.`);
  setInfo('adminContextDocsMaxCharsHint', `문서 컨텍스트 예산 ${formatCharsCompact(docChars)}입니다.`);
  setInfo('adminContextCodeMaxCharsHint', `코드 컨텍스트 예산 ${formatCharsCompact(codeChars)}입니다.`);

  const urlMaxBytesField = document.getElementById('adminUrlMaxBytes');
  const logRotateBytesField = document.getElementById('adminLogRotateMaxBytes');
  const urlMaxBytes = previewMegabytesToBytes(urlMaxBytesField?.value, 20 * BYTES_PER_MB);
  const logRotateBytes = previewMegabytesToBytes(logRotateBytesField?.value, 20 * BYTES_PER_MB);
  setInfo('adminUrlMaxBytesHint', `현재 최대 다운로드 크기 ${formatBytesCompact(urlMaxBytes)}입니다. 입력 단위는 MB입니다.`);
  setInfo('adminLogRotateMaxBytesHint', `현재 로그 회전 임계값 ${formatBytesCompact(logRotateBytes)}입니다. 입력 단위는 MB입니다.`);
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
  const currentValue =
    String(select.value || '').trim() ||
    String(state.configSnapshot?.saved?.upstream?.model || state.configSnapshot?.applied?.upstream?.model || '').trim() ||
    options[0]?.id ||
    fallbackModelId();

  select.innerHTML = options
    .map((row) => `<option value="${esc(row.id)}">${esc(row.label || row.id)}</option>`)
    .join('');

  const nextValue =
    options.find((row) => row.id === currentValue)?.id ||
    options.find((row) => row.id === state.configSnapshot?.saved?.upstream?.model)?.id ||
    options[0]?.id ||
    fallbackModelId();
  select.value = nextValue;
  select.disabled = state.adminModelOptionsLoading;
  if (refreshBtn) refreshBtn.disabled = state.adminModelOptionsLoading;

  const selected = findAdminModelRecord(nextValue);
  const family = selected?.family || formatModelMetaValue(selected?.families);
  const chips = [
    selected?.ownedBy ? `provider ${selected.ownedBy}` : '',
    selected?.parameterSize ? `size ${selected.parameterSize}` : '',
    selected?.quantization ? `quant ${selected.quantization}` : ''
  ].filter(Boolean);
  metaGrid.innerHTML = `
    <section class="admin-meta-hero">
      <div class="admin-meta-copy">
        <span class="admin-meta-label">선택 모델</span>
        <strong class="admin-meta-title">${esc(selected?.label || selected?.id || '-')}</strong>
        <span class="admin-meta-note">${esc(selected?.description || '기본 질의와 RAG 응답에 공통으로 쓰는 모델입니다.')}</span>
      </div>
      <div class="admin-meta-chip-row">
        ${chips.length ? chips.map((chip) => `<span class="admin-meta-chip">${esc(chip)}</span>`).join('') : '<span class="admin-meta-chip">metadata unavailable</span>'}
      </div>
    </section>
    ${adminMiniStatHtml('ID', selected?.id || '-', '실제 저장되는 식별자', '')}
    ${adminMiniStatHtml('Context', formatModelMetaValue(selected?.contextWindow, ' tokens'), '입력 한도', '')}
    ${adminMiniStatHtml('Output', formatModelMetaValue(selected?.maxOutputTokens, ' tokens'), '출력 한도', '')}
    ${adminMiniStatHtml('Family', family || '-', selected?.format || '모델 계열', '')}
  `;

  if (state.adminModelOptionsLoading) {
    setNotice('adminModelCatalogNotice', '백엔드에서 모델 카탈로그를 불러오는 중입니다.', 'neutral');
  } else if (state.adminModelOptionsError) {
    setNotice('adminModelCatalogNotice', `모델 카탈로그 조회 실패: ${state.adminModelOptionsError}`, 'warning');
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
        <span class="admin-meta-note">${esc(exists ? '앱 내부 시크릿 저장소 기준으로 즉시 재사용 가능합니다.' : '토큰 저장 전에는 모델 동기화와 실제 호출이 제한됩니다.')}</span>
      </div>
      <div class="admin-meta-chip-row">
        <span class="admin-meta-chip">${esc(`profile ${state.tokenMeta.profileId || 'default'}`)}</span>
        <span class="admin-meta-chip">${esc(state.tokenMeta.sizeBytes ? formatBytesCompact(state.tokenMeta.sizeBytes) : 'size unknown')}</span>
      </div>
    </section>
    ${adminMiniStatHtml('상태', exists ? '저장됨' : '미저장', exists ? '재시작 없이 즉시 반영' : '먼저 저장 필요', exists ? 'good' : 'warning')}
    ${adminMiniStatHtml('최근 저장', state.tokenMeta.modifiedAt ? formatTime(state.tokenMeta.modifiedAt) : '-', '마지막 변경 시각', '')}
    ${adminMiniStatHtml('보관 위치', '앱 내부 시크릿', '파일 경로는 UI에서 숨김', '')}
  `;
  renderAdminUi();
  renderAdminOverview();
}

function renderSidebarSummary() {
  const el = document.getElementById('sidebarSummary');
  if (!el) return;

  const upstreamReady = Boolean(state.status?.upstream?.appliedBaseUrl);
  const tokenReady = Boolean(state.status?.upstream?.appliedTokenConfigured || state.status?.upstream?.storedTokenExists);
  const docTotal = totalKbChunks(state.kbStats?.doc);
  const codeTotal = totalKbChunks(state.kbStats?.code);
  const activeJobs = activeJobCount();

  el.innerHTML = [
    compactMetricHtml('Upstream', upstreamReady ? 'Ready' : 'Setup', tokenReady ? '토큰 상태 확인됨' : '토큰 필요', upstreamReady ? 'good' : 'warning'),
    compactMetricHtml('Knowledge', `${formatNumber(docTotal + codeTotal)}`, `${formatNumber(docTotal)} doc / ${formatNumber(codeTotal)} code`, ''),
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

function renderViews() {
  const workspace = document.getElementById('view-workspace');
  const knowledge = document.getElementById('view-knowledge');
  const operations = document.getElementById('view-operations');
  const admin = document.getElementById('view-admin');

  workspace.innerHTML = `
    <div class="workspace-shell">
      <section class="panel workspace-session-panel">
        <div class="workspace-session-header">
          <div class="workspace-session-title-block">
            <p class="eyebrow">WORKSPACE</p>
            <h2>작업 설정</h2>
          </div>
          <div class="segmented-control workspace-mode-switch">
            <button type="button" class="secondary" data-workspace-mode="chat">대화</button>
            <button type="button" class="secondary" data-workspace-mode="bulk">대량 조회</button>
          </div>
        </div>
        <div id="workspaceChatControls" class="workspace-mode-panel">
          <div class="workspace-mode-panel-head">
            <div class="workspace-mode-panel-actions">
              <span id="workspaceChatControlsNotice" class="pill subtle workspace-runtime-summary-pill">Balanced · RAG · 문서 8 / 코드 8</span>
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
                  <span class="workspace-runtime-label">검색 설정</span>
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
                    <span>문서 Top-K</span>
                    <div class="workspace-range-control">
                      <input id="sessionDocTopK" type="number" min="1" max="50" />
                      <input id="sessionDocTopKRange" type="range" min="1" max="50" step="1" />
                    </div>
                  </label>
                  <label class="field compact-field workspace-range-field">
                    <span>코드 Top-K</span>
                    <div class="workspace-range-control">
                      <input id="sessionCodeTopK" type="number" min="1" max="50" />
                      <input id="sessionCodeTopKRange" type="range" min="1" max="50" step="1" />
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
              <span class="workspace-runtime-label">대량 조회 설정</span>
              <h3>대량 조회 설정</h3>
            </div>
            <div class="workspace-mode-panel-actions">
              <span id="workspaceBulkControlsNotice" class="pill subtle workspace-runtime-summary-pill">선택 문서를 확인한 뒤 질의를 실행하세요.</span>
              <button type="button" class="secondary slim-btn" id="toggleWorkspaceBulkControlsBtn" aria-expanded="false">대량 조회 설정 펼치기</button>
            </div>
          </div>
          <section id="workspaceBulkControlsPanel" class="workspace-runtime-card workspace-bulk-controls" hidden>
            <div class="workspace-runtime-compact-grid bulk-query-runtime-grid">
              <section class="workspace-runtime-card workspace-runtime-bulk-form-card">
                <div class="field-grid two">
                  <label class="field compact-field">
                    <span>출력 형식</span>
                    <select id="bulkQueryOutputFormat">
                      <option value="markdown_table">Markdown 표</option>
                      <option value="markdown_list">Markdown 목록</option>
                      <option value="json">JSON 데이터</option>
                    </select>
                  </label>
                  <label class="field compact-field">
                    <span>스캔 단위</span>
                    <select id="bulkQueryScanUnit">
                      <option value="auto">자동 스캔</option>
                      <option value="section">단락 기준</option>
                      <option value="article">조문/항목 기준</option>
                      <option value="heading">제목 기준</option>
                      <option value="chunk">작은 단위</option>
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
                    <span>결과 저장</span>
                    <select id="bulkQuerySaveMode">
                      <option value="preview_only">미리보기만</option>
                      <option value="derived_doc">파생 문서 저장</option>
                    </select>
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
            <div class="composer-input-shell">
              <textarea id="chatPrompt" placeholder="메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈"></textarea>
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
              <button type="button" class="secondary hidden" id="workspaceCopyResultBtn" data-bulk-copy-result="markdown">결과 복사</button>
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
    <section class="panel page-intro knowledge-page-intro">
      <div class="page-intro-copy">
        <p class="eyebrow">KNOWLEDGE</p>
        <h2>지식베이스 관리</h2>
        <p>문서와 코드를 고르고, 필요한 내용만 바로 수정하거나 다시 수집합니다.</p>
      </div>
    </section>

    <section class="panel knowledge-shell-panel">
      <div class="knowledge-shell-header">
        <div class="knowledge-shell-toolbar">
          <div class="knowledge-shell-title-block">
            <p class="eyebrow">LIBRARY</p>
            <h2>라이브러리와 편집기</h2>
            <p class="panel-copy">왼쪽에서는 가볍게 탐색하고, 오른쪽에서는 선택한 항목을 넓게 읽고 수정합니다.</p>
          </div>
          <div class="knowledge-shell-actions">
            <div class="segmented-control knowledge-tab-switch">
              <button type="button" class="secondary" data-knowledge-tab="docs">문서</button>
              <button type="button" class="secondary" data-knowledge-tab="code">코드</button>
            </div>
            <div class="toolbar wrap knowledge-shell-action-buttons">
              <button type="button" data-knowledge-open-modal="docs">문서 추가</button>
              <button type="button" class="secondary" data-knowledge-open-modal="code">코드 추가</button>
            </div>
          </div>
        </div>
      </div>
      <div class="knowledge-stage-body">
        <aside class="knowledge-sidebar">
          <div id="knowledgeSidebar"></div>
        </aside>
        <section class="knowledge-detail">
          <div class="knowledge-status-panel">
            <span id="ingestResultNotice" class="notice neutral">작업을 실행하면 상태가 여기에 표시됩니다.</span>
            <div id="ingestActivityPanel" hidden></div>
          </div>
          <div id="knowledgeDetail" class="knowledge-detail-host"></div>
        </section>
      </div>
    </section>
    <div id="knowledgeModalHost"></div>
  `;

  operations.innerHTML = `
    <section class="panel page-intro">
      <div class="page-intro-copy">
        <p class="eyebrow">OPERATIONS</p>
        <h2>작업 큐와 상태</h2>
      </div>
      <div class="summary-grid compact-summary" id="opsSummary"></div>
    </section>

    <section class="panel">
      <div class="panel-head">
        <div>
          <p class="eyebrow">JOBS</p>
          <h2>작업 모니터</h2>
        </div>
        <div class="toolbar wrap">
          <button type="button" id="refreshJobs" class="secondary">새로고침</button>
          <label class="field inline-field compact-field">
            <span>보기</span>
            <select id="jobFilter">
              <option value="all">전체</option>
              <option value="active">진행 중</option>
              <option value="failed">실패</option>
              <option value="completed">완료</option>
            </select>
          </label>
          <span id="jobCountPill" class="pill subtle">0건</span>
          <label class="field inline-field">
            <span>취소 Job ID</span>
            <input id="cancelJobId" placeholder="job-uuid" />
          </label>
          <button type="button" id="cancelJob" class="danger">취소</button>
        </div>
      </div>
      <div id="jobsList" class="jobs-list"></div>
    </section>

    <div class="split-grid">
      <section class="panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">HISTORY</p>
            <h2>히스토리 스냅샷</h2>
          </div>
          <button type="button" id="refreshHistory" class="secondary">히스토리 갱신</button>
        </div>
        <pre id="historySummary">로딩 중...</pre>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">STATUS</p>
            <h2>런타임 상태</h2>
          </div>
          <button type="button" id="refreshStatus" class="secondary">상태 갱신</button>
        </div>
        <pre id="opsStatusSummary">로딩 중...</pre>
      </section>
    </div>

    <section class="panel">
      <details class="details-block">
        <summary>Raw diagnostics</summary>
        <div class="split-grid raw-grid">
          <pre id="jobsRaw"></pre>
          <pre id="opsRawConfig"></pre>
        </div>
      </details>
    </section>
  `;

  admin.innerHTML = `
    <div class="admin-shell">
      <section class="panel admin-hero-panel">
        <div class="admin-hero-head">
          <div class="page-intro-copy">
            <p class="eyebrow">ADMIN</p>
            <h2>운영 제어 센터</h2>
            <p>자주 만지는 연결값과 기본 정책만 앞에 두고, 드문 튜닝값은 고급 모드 뒤로 숨긴 운영 화면입니다.</p>
          </div>
          <div class="admin-hero-actions">
            <label class="field checkbox-field admin-show-advanced-field">
              <span>고급 설정 표시</span>
              <input id="adminShowAdvanced" type="checkbox" />
            </label>
            <span id="adminAdvancedSummary" class="admin-hero-meta">고급 설정은 숨겨져 있습니다.</span>
            <span id="adminNotice" class="notice neutral">설정을 불러오는 중입니다.</span>
          </div>
        </div>
        <div id="adminOverview" class="admin-overview-grid"></div>
      </section>

      <div class="admin-main-grid">
        <section class="panel admin-primary-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">REQUIRED</p>
              <h2>필수 연결 정보</h2>
              <p class="panel-copy">Base URL, 토큰, 기본 모델만 먼저 보이게 정리했습니다.</p>
            </div>
          </div>
          <div class="admin-core-grid">
            <section class="admin-focus-card admin-connection-card">
              <div class="admin-section-head">
                <div>
                  <p class="eyebrow">UPSTREAM</p>
                  <h3>백엔드 연결과 기본 모델</h3>
                </div>
                <div class="toolbar wrap">
                  <button type="button" id="refreshAdminModelCatalogBtn" class="secondary">모델 동기화</button>
                </div>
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

            <section class="admin-focus-card admin-token-card">
              <div class="admin-section-head">
                <div>
                  <p class="eyebrow">TOKEN</p>
                  <h3>Bearer Token</h3>
                </div>
                <div class="toolbar wrap">
                  <button type="button" id="checkUpstreamToken" class="secondary">토큰 상태 확인</button>
                  <button type="button" id="saveUpstreamToken">토큰 저장</button>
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
          </div>
        </section>

        <section class="panel admin-primary-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">DEFAULTS</p>
              <h2>기본 RAG 정책</h2>
              <p class="panel-copy">Top-K와 컨텍스트 예산만 빠르게 조절할 수 있게 두었습니다.</p>
            </div>
          </div>
          <div class="admin-section-stack">
            <section class="admin-focus-card">
              <div class="field-grid two">
                <label class="field checkbox-field two-col">
                  <span>기본 RAG 활성화</span>
                  <input id="adminRagEnabledDefault" type="checkbox" />
                </label>
                <label class="field admin-range-field">
                  <span>문서 Top-K 기본값</span>
                  <div class="admin-range-control">
                    <input id="adminDocTopKDefault" type="number" min="1" max="20" value="8" />
                    <input id="adminDocTopKDefaultRange" type="range" min="1" max="20" step="1" value="8" />
                  </div>
                  <span id="adminDocTopKDefaultHint" class="admin-field-hint"></span>
                </label>
                <label class="field admin-range-field">
                  <span>코드 Top-K 기본값</span>
                  <div class="admin-range-control">
                    <input id="adminCodeTopKDefault" type="number" min="1" max="20" value="8" />
                    <input id="adminCodeTopKDefaultRange" type="range" min="1" max="20" step="1" value="8" />
                  </div>
                  <span id="adminCodeTopKDefaultHint" class="admin-field-hint"></span>
                </label>
                <label class="field admin-range-field">
                  <span>총 컨텍스트 글자수</span>
                  <div class="admin-range-control">
                    <input id="adminContextMaxCharsTotal" type="number" min="4000" step="1000" value="24000" />
                    <input id="adminContextMaxCharsTotalRange" type="range" min="4000" max="48000" step="1000" value="24000" />
                  </div>
                  <span id="adminContextMaxCharsTotalHint" class="admin-field-hint"></span>
                </label>
                <label class="field admin-range-field">
                  <span>문서 컨텍스트 예산</span>
                  <div class="admin-range-control">
                    <input id="adminContextDocsMaxChars" type="number" min="2000" step="1000" value="14000" />
                    <input id="adminContextDocsMaxCharsRange" type="range" min="2000" max="32000" step="1000" value="14000" />
                  </div>
                  <span id="adminContextDocsMaxCharsHint" class="admin-field-hint"></span>
                </label>
                <label class="field admin-range-field">
                  <span>코드 컨텍스트 예산</span>
                  <div class="admin-range-control">
                    <input id="adminContextCodeMaxChars" type="number" min="2000" step="1000" value="10000" />
                    <input id="adminContextCodeMaxCharsRange" type="range" min="2000" max="32000" step="1000" value="10000" />
                  </div>
                  <span id="adminContextCodeMaxCharsHint" class="admin-field-hint"></span>
                </label>
              </div>
            </section>
          </div>
        </section>

        <section class="panel admin-secondary-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">INGEST</p>
              <h2>문서 수집 기본값</h2>
              <p class="panel-copy">저장 엔진과 일반적인 다운로드 제한만 남겼습니다.</p>
            </div>
          </div>
          <div class="field-grid two">
            <label class="field">
              <span>Doc Store Mode</span>
              <select id="adminDocStoreMode">
                <option value="lancedb_required">lancedb_required</option>
                <option value="lancedb_prefer">lancedb_prefer</option>
                <option value="json_only">json_only</option>
              </select>
            </label>
            <label class="field">
              <span>URL Max Size</span>
              <div class="admin-unit-input">
                <input id="adminUrlMaxBytes" type="number" min="1" step="1" value="20" />
                <span class="admin-unit-pill">MB</span>
              </div>
              <span id="adminUrlMaxBytesHint" class="admin-field-hint"></span>
            </label>
          </div>
        </section>

        <section class="panel admin-secondary-panel">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">BACKGROUND</p>
              <h2>지식 정리 기본값</h2>
              <p class="panel-copy">분석 기능 활성화와 실행 모드만 먼저 노출합니다.</p>
            </div>
          </div>
          <div class="field-grid two">
            <label class="field checkbox-field">
              <span>분석 기능 활성화</span>
              <input id="adminAgenticAnalysisEnabled" type="checkbox" />
            </label>
            <label class="field">
              <span>실행 모드</span>
              <select id="adminAgenticAnalysisMode">
                <option value="off">off</option>
                <option value="manual_only">manual_only</option>
                <option value="auto">auto</option>
              </select>
            </label>
          </div>
        </section>
      </div>

      <div id="adminAdvancedSections" class="admin-advanced-zone hidden">
        <section class="panel admin-advanced-panel" data-admin-advanced-block="retrieval">
          <div class="admin-panel-head">
            <div>
              <p class="eyebrow">ADVANCED</p>
              <h2>Retrieval 세부 튜닝</h2>
            </div>
          </div>
          <div class="field-grid two">
            <label class="field">
              <span>Embedding Provider</span>
              <input id="adminEmbeddingProvider" type="text" value="builtin_nomic" />
            </label>
            <label class="field">
              <span>Embedding Model</span>
              <input id="adminEmbeddingModel" type="text" value="nomic-ai/nomic-embed-text-v1.5" />
            </label>
            <label class="field">
              <span>Embedding Failure Policy</span>
              <select id="adminEmbeddingFallbackPolicy">
                <option value="strict">strict</option>
                <option value="fallback_to_builtin">fallback_to_builtin</option>
              </select>
            </label>
            <label class="field">
              <span>Contextualization Provider</span>
              <input id="adminContextualizationProvider" type="text" value="heuristic" />
            </label>
            <label class="field">
              <span>Contextualization Model</span>
              <input id="adminContextualizationModel" type="text" value="heuristic-contextualizer-v1" />
            </label>
            <label class="field checkbox-field">
              <span>Reranker 활성화</span>
              <input id="adminRerankerEnabled" type="checkbox" />
            </label>
            <label class="field">
              <span>Reranker Provider</span>
              <input id="adminRerankerProvider" type="text" value="openai_compatible" />
            </label>
            <label class="field">
              <span>Reranker Model</span>
              <input id="adminRerankerModel" type="text" value="" placeholder="비우면 upstream 기본 모델 사용" />
            </label>
            <label class="field">
              <span>Reranker Failure Policy</span>
              <select id="adminRerankerFallbackPolicy">
                <option value="fallback_to_heuristic">fallback_to_heuristic</option>
                <option value="strict">strict</option>
              </select>
            </label>
            <label class="field">
              <span>Rerank Candidate Count</span>
              <input id="adminRerankCandidateCount" type="number" min="1" value="60" />
            </label>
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
            <label class="field">
              <span>Query Expansion Mode</span>
              <input id="adminQueryExpansionMode" type="text" value="selective" />
            </label>
            <label class="field">
              <span>Query Expansion Provider</span>
              <input id="adminQueryExpansionProvider" type="text" value="openai_compatible" />
            </label>
            <label class="field">
              <span>Query Expansion Model</span>
              <input id="adminQueryExpansionModel" type="text" value="" placeholder="비우면 upstream 기본 모델 사용" />
            </label>
            <label class="field">
              <span>Query Expansion Failure Policy</span>
              <select id="adminQueryExpansionFallbackPolicy">
                <option value="fallback_to_heuristic">fallback_to_heuristic</option>
                <option value="strict">strict</option>
              </select>
            </label>
          </div>
        </section>

        <div class="admin-advanced-grid">
          <section class="panel admin-advanced-panel" data-admin-advanced-block="analysis">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">ANALYSIS</p>
                <h2>지식 정리 세부 옵션</h2>
              </div>
            </div>
            <div class="field-grid two">
              <label class="field">
                <span>분석 모델</span>
                <input id="adminAgenticAnalysisModel" type="text" value="" placeholder="비우면 upstream 기본 모델 사용" />
              </label>
              <label class="field">
                <span>최대 Step</span>
                <input id="adminAgenticAnalysisMaxSteps" type="number" min="1" value="6" />
              </label>
              <label class="field">
                <span>최대 Source 수</span>
                <input id="adminAgenticAnalysisMaxSources" type="number" min="1" value="40" />
              </label>
              <label class="field">
                <span>병렬 Read 수</span>
                <input id="adminAgenticAnalysisParallelReads" type="number" min="1" value="4" />
              </label>
              <label class="field">
                <span>최대 Follow-up 수</span>
                <input id="adminAgenticAnalysisMaxFollowups" type="number" min="0" value="2" />
              </label>
              <label class="field">
                <span>Writeback Mode</span>
                <select id="adminAgenticAnalysisWritebackMode">
                  <option value="metadata">metadata</option>
                  <option value="derived_doc">derived_doc</option>
                  <option value="both">both</option>
                </select>
              </label>
              <label class="field checkbox-field">
                <span>전역 요약 생성</span>
                <input id="adminAgenticAnalysisEnableGlobalSummary" type="checkbox" />
              </label>
              <label class="field checkbox-field">
                <span>중복 탐지</span>
                <input id="adminAgenticAnalysisEnableDedup" type="checkbox" />
              </label>
              <label class="field checkbox-field">
                <span>엔티티 추출</span>
                <input id="adminAgenticAnalysisEnableEntities" type="checkbox" />
              </label>
              <label class="field checkbox-field">
                <span>주제 추출</span>
                <input id="adminAgenticAnalysisEnableTopics" type="checkbox" />
              </label>
            </div>
          </section>

          <section class="panel admin-advanced-panel" data-admin-advanced-block="ingest">
            <div class="admin-panel-head">
              <div>
                <p class="eyebrow">NETWORK</p>
                <h2>다운로드/로그 세부 옵션</h2>
              </div>
            </div>
            <div class="field-grid two">
              <label class="field">
                <span>API Timeout(ms)</span>
                <input id="adminUpstreamTimeoutMs" type="number" min="1" value="60000" />
              </label>
              <label class="field">
                <span>Connect Timeout(ms)</span>
                <input id="adminConnectTimeoutMs" type="number" min="1" value="5000" />
              </label>
              <label class="field">
                <span>Read Timeout(ms)</span>
                <input id="adminReadTimeoutMs" type="number" min="1" value="30000" />
              </label>
              <label class="field">
                <span>Redirect Limit</span>
                <input id="adminRedirectLimit" type="number" min="1" value="5" />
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

      <section class="panel admin-sticky-actions">
        <div class="admin-sticky-copy">
          <p class="eyebrow">ACTIONS</p>
          <h3>현재 위치에서 바로 저장</h3>
          <p class="panel-copy">스크롤 위치와 상관없이 다시 읽기, 폼 되돌리기, 저장을 바로 실행할 수 있습니다.</p>
        </div>
        <div class="toolbar wrap">
          <button type="button" id="loadConfigBtn" class="secondary">다시 읽기</button>
          <button type="button" id="resetConfigDraftBtn" class="secondary">폼 되돌리기</button>
          <button type="button" id="saveConfigBtn">설정 저장</button>
        </div>
      </section>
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
  renderKnowledgeModal();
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

function resolveActiveThreadId(groups, preferredThreadId = '') {
  const rows = Array.isArray(groups) ? groups : [];
  const preferredId = String(preferredThreadId || '').trim();
  if (preferredId && rows.some((row) => row.threadId === preferredId)) {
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
  currentPill.textContent = state.threadId;

  if (!rows.length) {
    list.innerHTML = `<p class="empty-note">${state.threadQuery.trim() ? '검색 결과가 없습니다.' : '대화가 아직 없습니다.'}</p>`;
    return;
  }

  list.innerHTML = rows
    .map((row) => {
      const active = row.threadId === state.threadId ? 'active' : '';
      const count = Array.isArray(row.messages) ? row.messages.length : 0;
      return `
        <button type="button" class="thread-item ${active}" data-thread-id="${esc(row.threadId)}">
          <span class="thread-item-title-row">
            <span class="thread-item-title">${esc(row.threadId)}</span>
            <span class="thread-item-count">${esc(`${count}개`)}</span>
          </span>
          <span class="thread-item-preview">${esc(latestThreadPreview(row.messages))}</span>
          <span class="thread-item-time">${esc(formatTime(row.updatedAt))}</span>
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

  if (!rows.length) {
    list.innerHTML = `<p class="empty-note">${state.bulkRunQuery.trim() ? '검색 결과가 없습니다.' : 'Bulk 실행 결과가 아직 없습니다.'}</p>`;
    return;
  }

  list.innerHTML = rows
    .map((row) => {
      const active = row.jobId === activeId ? 'active' : '';
      const title = row.query || 'bulk query';
      const scopeMeta = bulkScopeMeta(row.scope);
      const count = row.active ? row.statusLabel : `결과 ${formatNumber(row.acceptedRows || 0)}개`;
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
          <span class="thread-item-preview">${esc(preview || 'bulk run')}</span>
          <span class="thread-item-time">${esc(when || '-')}</span>
        </button>
      `;
    })
    .join('');
}

function renderWorkspaceSidebar() {
  syncWorkspaceSidebarMode();
  const newButton = document.getElementById('newThreadBtn');
  const sectionLabel = document.getElementById('workspaceSidebarSectionLabel');
  const searchLabel = document.getElementById('workspaceSidebarSearchLabel');
  const currentLabel = document.getElementById('workspaceSidebarCurrentLabel');
  const searchInput = document.getElementById('threadSearch');
  const bulkMode = currentWorkspaceMode() === 'bulk';

  if (newButton) {
    newButton.textContent = bulkMode ? '+ 새 Bulk Query' : '+ 새 대화';
  }
  if (sectionLabel) {
    sectionLabel.textContent = bulkMode ? 'BULK RUNS' : 'CONVERSATIONS';
  }
  if (searchLabel) {
    searchLabel.textContent = bulkMode ? 'Bulk 실행 검색' : '대화 검색';
  }
  if (currentLabel) {
    currentLabel.textContent = bulkMode ? '현재 실행' : '현재 스레드';
  }
  if (searchInput) {
    searchInput.placeholder = bulkMode ? '질의문 또는 실행 상태 검색' : '스레드명 또는 최근 메시지 검색';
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

  const forceScrollToBottom = Boolean(options.forceScrollToBottom);
  const combined = [...state.messages, ...state.pendingMessages];
  const shouldStickToBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;

  if (!combined.length) {
    box.innerHTML = emptyConversationHtml();
    bindEmptyConversationActions(box);
  } else if (window.ChatMarkdownViewer?.renderConversation) {
    window.ChatMarkdownViewer.renderConversation(box, {
      messages: combined.map((msg) => ({
        role: msg.role === 'user' ? 'user' : 'assistant',
        content: String(msg.content || ''),
        created_at: msg.created_at,
        streaming: Boolean(msg.streaming)
      })),
      emptyText: '첫 질문을 보내면 이곳에 대화가 쌓입니다.'
    });
  } else {
    box.innerHTML = combined
      .map((msg) => {
        const role = msg.role === 'user' ? 'user' : 'assistant';
        const roleName = role === 'user' ? 'You' : 'Assistant';
        const streaming = msg.streaming ? '<span class="message-streaming">streaming</span>' : '';
        return `
          <article class="message ${role}">
            <span class="message-meta"><span class="message-role">${roleName}</span><span>${esc(formatTime(msg.created_at))}</span>${streaming}</span>
            <div class="message-body">${esc(msg.content || '')}</div>
          </article>
        `;
      })
      .join('');
  }

  window.requestAnimationFrame(() => {
    if (forceScrollToBottom || shouldStickToBottom || combined.length <= 1 || state.sending || state.activeStreamRequestId) {
      scrollScrollableToBottom(box, { smooth: !forceScrollToBottom && !state.sending && !state.activeStreamRequestId });
    }
  });
}

function renderKnowledgeSummary() {
  const el = document.getElementById('knowledgeSummary');
  if (!el) {
    renderSidebarSummary();
    return;
  }
  const docSources = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const manualEntries = Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries.length : 0;
  const indexedRepos = Array.isArray(state.indexedRepos) ? state.indexedRepos.length : 0;
  const staleDocs = (Array.isArray(state.docSources) ? state.docSources : []).filter((row) => row.reindex_required).length;
  const staleCode =
    (Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries : []).filter((row) => row.reindex_required).length +
    (Array.isArray(state.indexedRepos) ? state.indexedRepos : []).filter((row) => row.reindex_required).length;
  const docChunks = totalKbChunks(state.kbStats?.doc);
  const codeChunks = totalKbChunks(state.kbStats?.code);
  const docMode = state.configSnapshot?.saved?.docIngest?.docStoreMode || '-';
  const lanceName = state.status?.lanceStatus?.loadedName || 'fallback';
  const engineLabel = state.status?.lanceEnabled ? lanceName : docMode === 'json_only' ? 'json only' : 'fallback';
  const docSqliteEnabled = state.status?.doc_sqlite_enabled ?? state.status?.docSqliteEnabled;
  const codeSqliteEnabled = state.status?.code_sqlite_enabled ?? state.status?.codeSqliteEnabled;
  const docSqliteLabel = docSqliteEnabled ? 'doc sqlite ok' : 'doc sqlite off';
  const codeSqliteLabel = codeSqliteEnabled ? 'code sqlite ok' : 'code sqlite off';
  const sqliteDisableReason = String(state.status?.disable_reason || '').trim();
  const sqliteNote = sqliteDisableReason
    ? `${docSqliteLabel} · ${codeSqliteLabel} · ${sqliteDisableReason.length > 96 ? `${sqliteDisableReason.slice(0, 93)}...` : sqliteDisableReason}`
    : `${docSqliteLabel} · ${codeSqliteLabel}`;
  const activeJobs = activeJobCount();
  const analysisJob = activeAnalysisJob();
  const analysisNotice = activeAnalysisNotice();
  const analysisDerivedDocs = Array.isArray(state.analysisResults) ? state.analysisResults.length : 0;
  const latestAnalysisAt = latestAnalysisUpdatedAt();

  el.innerHTML = [
    metricCardHtml('Docs', `${formatNumber(docSources)}개`, `${formatNumber(docChunks)} doc chunks`, ''),
    metricCardHtml('Manual Code', `${formatNumber(manualEntries)}개`, `${formatNumber(codeChunks)} code chunks`, ''),
    metricCardHtml(
      'Indexed Repos',
      `${formatNumber(indexedRepos)}개`,
      activeJobs ? `${formatNumber(activeJobs)} active jobs` : '레포 단위 재인덱싱/제거 가능',
      activeJobs ? 'warning' : ''
    ),
    metricCardHtml(
      'Doc Store Mode',
      docMode,
      `engine: ${engineLabel} · ${sqliteNote}`,
      docMode === 'json_only' || !docSqliteEnabled || !codeSqliteEnabled ? 'warning' : ''
    ),
    metricCardHtml(
      'Reindex Needed',
      `${formatNumber(staleDocs + staleCode)}개`,
      `${formatNumber(staleDocs)} doc / ${formatNumber(staleCode)} code`,
      staleDocs + staleCode > 0 ? 'warning' : 'good'
    ),
    metricCardHtml(
      'Analysis',
      analysisJob ? String(analysisJob.phase || 'running') : analysisDerivedDocs ? `${formatNumber(analysisDerivedDocs)}개` : 'idle',
      analysisJob
        ? formatJobProgress(analysisJob.progress) || analysisNotice.text
        : latestAnalysisAt
          ? `${safeDateLabel(latestAnalysisAt)} · derived docs ${formatNumber(analysisDerivedDocs)}`
          : analysisNotice.text,
      analysisJob ? 'warning' : analysisDerivedDocs ? 'good' : ''
    )
  ].join('');
  renderBulkQueryStageSummaryFromState();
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
  const outputMeta = bulkOutputFormatMeta(state.bulkQueryOutputFormat);
  const scanMeta = bulkScanUnitMeta(state.bulkQueryScanUnit);
  const saveMeta = bulkSaveModeMeta(state.bulkQuerySaveMode);

  el.innerHTML = [
    metricCardHtml(
      '실행 범위',
      currentBulkQueryScopeUsesSelection() ? `${formatNumber(selectedDocs)}개` : `${formatNumber(totalDocs)}개`,
      currentBulkQueryScopeUsesSelection() ? '선택 문서만 순차 스캔' : '전체 문서를 순차 스캔',
      currentBulkQueryScopeUsesSelection() && selectedDocs === 0 ? 'warning' : ''
    ),
    metricCardHtml(
      '출력 형식',
      outputMeta.label,
      `${scanMeta.label} · ${saveMeta.label}`,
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
      activeResult ? `결과 ${formatNumber(activeResult?.stats?.accepted_rows || 0)}개` : '-',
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
    bulkToggle.textContent = state.workspaceControlsExpanded ? '대량 조회 설정 접기' : '대량 조회 설정 펼치기';
    bulkToggle.setAttribute('aria-expanded', String(state.workspaceControlsExpanded));
  }
  if (eyebrow) eyebrow.textContent = bulkMode ? '대량 조회' : '대화';
  if (title) title.textContent = bulkMode ? '대량 조회 작업면' : '대화 작업면';
  if (composerLabel) composerLabel.textContent = bulkMode ? '질의' : '질문';
  renderWorkspaceTuningUi();
  resizeWorkspacePrompt();
}

function renderWorkspaceConversation(options = {}) {
  renderWorkspaceModeUi();
  if (currentWorkspaceMode() === 'bulk') {
    renderBulkQueryConversation();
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
  const codeTopKField = document.getElementById('adminCodeTopKDefault');
  const totalCharsField = document.getElementById('adminContextMaxCharsTotal');
  const docModeField = document.getElementById('adminDocStoreMode');
  const logLevelField = document.getElementById('adminLogLevel');
  const analysisModeField = document.getElementById('adminAgenticAnalysisMode');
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
  const docTopK = previewPositiveInt(docTopKField?.value, cfg.rag?.docTopKDefault || 8);
  const codeTopK = previewPositiveInt(codeTopKField?.value, cfg.rag?.codeTopKDefault || 8);
  const totalChars = previewPositiveInt(totalCharsField?.value, cfg.rag?.contextMaxCharsTotal || 24000, 4000);
  const docMode = String(docModeField?.value || cfg.docIngest?.docStoreMode || '-').trim() || '-';
  const logLevel = String(logLevelField?.value || cfg.logging?.level || '-').trim() || '-';
  const analysisMode = String(analysisModeField?.value || cfg.rag?.agenticAnalysisMode || 'manual_only').trim() || 'manual_only';
  const timeoutMs = previewPositiveInt(document.getElementById('adminUpstreamTimeoutMs')?.value, cfg.provider?.upstreamTimeoutMs || 60000);

  el.innerHTML = [
    adminOverviewCardHtml(
      'Upstream',
      upstreamReady ? 'Ready' : 'Setup',
      upstreamReady ? baseUrl : 'Base URL을 설정하세요.',
      upstreamReady ? 'good' : 'warning',
      upstreamReady ? 'online' : 'needs setup'
    ),
    adminOverviewCardHtml(
      'Token',
      tokenReady ? 'Stored' : 'Missing',
      tokenReady ? '저장된 토큰이 있어 즉시 호출 가능합니다.' : '모델 동기화 전에 토큰을 먼저 저장하세요.',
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
      ragEnabled ? `${docTopK}/${codeTopK}` : 'Off',
      `${formatCharsCompact(totalChars)} · store ${docMode}`,
      ragEnabled ? 'good' : 'warning',
      ragEnabled ? 'enabled' : 'disabled'
    ),
    adminOverviewCardHtml(
      'KB Analysis',
      analysisMode,
      cfg.rag?.agenticAnalysisEnabled === false ? '백그라운드 분석이 비활성화됨' : `log ${logLevel} · background policy`,
      cfg.rag?.agenticAnalysisEnabled === false || analysisMode === 'off' ? 'warning' : 'good',
      cfg.rag?.agenticAnalysisEnabled === false || analysisMode === 'off' ? 'paused' : 'active'
    )
  ].join('');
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
        Number.isFinite(Number(result?.stats?.accepted_rows)) ? `결과 ${formatNumber(result.stats.accepted_rows)}개` : '',
        Number.isFinite(Number(result?.stats?.unit_count)) ? `단위 ${formatNumber(result.stats.unit_count)}개` : ''
      ]
        .filter(Boolean)
        .join(' · ')
    };
  }
  return {
    tone: 'neutral',
    text: '대량 조회 결과가 아직 없습니다.'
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
  const stateTitle = usingSelection
    ? selectedCount
      ? `${formatNumber(selectedCount)}개 문서가 이 질의에 포함됩니다.`
      : '이 질의에 포함될 문서를 먼저 선택하세요.'
    : `현재는 전체 ${formatNumber(allDocCount)}개 문서를 사용합니다.`;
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

function renderBulkQueryPickerModal() {
  const host = document.getElementById('bulkQueryModalHost');
  if (!host) return;
  if (!state.bulkQueryPickerOpen) {
    host.innerHTML = '';
    return;
  }
  const docs = filteredBulkQueryDocSources();
  const selectedSet = selectedBulkQuerySourceSet();
  const selectedRows = selectedBulkQueryRows();
  const selectedCount = selectedRows.length;
  const allDocCount = Array.isArray(state.docSources) ? state.docSources.length : 0;
  const typeOptions = bulkQuerySourceTypeOptions();
  const tagOptions = bulkQueryTagOptions();

  host.innerHTML = `
    <div class="knowledge-modal-backdrop" data-bulk-picker-close="backdrop">
      <section class="knowledge-modal-card bulk-picker-modal-card" role="dialog" aria-modal="true" aria-label="대량 조회 문서 선택">
        <div class="panel-head knowledge-editor-head">
          <div>
            <p class="eyebrow">문서 선택</p>
            <h2>이 질의에 포함할 문서 고르기</h2>
            <p class="panel-copy knowledge-editor-copy">문서를 클릭하면 바로 포함되며, 선택 문서 모드에서는 이 순서대로 문서를 읽습니다.</p>
          </div>
          <button type="button" class="secondary slim-btn" data-bulk-picker-close="button">닫기</button>
        </div>
        <div class="knowledge-modal-body bulk-picker-modal-body">
          <div class="bulk-picker-toolbar">
            <div class="bulk-picker-toolbar-main">
              <label class="field bulk-picker-search-field">
                <span>문서 검색</span>
                <input id="bulkQuerySourceSearch" placeholder="제목, 내용, 태그 검색" value="${escAttr(state.bulkQuerySourceSearch)}" />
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
            </div>
            <div class="toolbar wrap bulk-picker-toolbar-actions">
              <button type="button" data-bulk-select-all="visible">표시 문서 전체 선택</button>
              <button type="button" class="secondary" data-bulk-clear-selection="all" ${selectedCount ? '' : 'disabled'}>선택 비우기</button>
            </div>
          </div>
          <section class="bulk-picker-selection-tray ${selectedCount ? '' : 'empty'}">
            <div class="bulk-picker-selection-tray-head">
              <div>
                <span class="workspace-runtime-label">현재 선택</span>
                <h3>${esc(selectedCount ? `${formatNumber(selectedCount)}개 문서 선택됨` : '선택된 문서가 없습니다.')}</h3>
                <p class="panel-copy">
                  ${esc(
                    selectedCount
                      ? '선택된 문서는 선택 문서 모드에서 위에서 아래 순서대로 읽습니다. 드래그해서 순서를 바꿀 수 있습니다.'
                      : '아래 문서 목록에서 필요한 대상을 클릭해 현재 질의 범위를 만드세요.'
                  )}
                </p>
              </div>
              <button type="button" class="secondary" data-bulk-picker-close="done">완료</button>
            </div>
            ${renderBulkQuerySelectionPreviewList(selectedRows, {
              limit: 4,
              removable: true,
              reorderable: true,
              emptyCopy: '아직 선택된 문서가 없습니다.'
            })}
          </section>
          <div class="bulk-picker-results-head">
            <div>
              <span class="workspace-runtime-label">선택 가능한 문서</span>
              <h3>문서 목록</h3>
              <p class="panel-copy">${esc(`검색 결과 ${formatNumber(docs.length)}개 · 전체 ${formatNumber(allDocCount)}개`)}</p>
            </div>
          </div>
          <div class="knowledge-record-list bulk-picker-record-list">
            ${
              docs.length
                ? docs
                    .map((row) => {
                      const sourceUri = String(row.source_uri || '');
                      const selected = selectedSet.has(sourceUri);
                      const badges = selected ? [{ label: '포함됨', tone: 'good' }] : [];
                      const preview = String(row?.source_type || '').trim() === 'paste'
                        ? String(row?.preview_text || '').trim()
                        : '';
                      return renderKnowledgeRecordRow({
                        active: selected,
                        kicker: selected ? '포함됨' : docSourceTypeLabel(row.source_type),
                        badges,
                        title: row.title || sourceUri,
                        sub: bulkQuerySourceSubLabel(row),
                        meta: bulkQuerySourceMetaLabel(row, { includeTags: true }),
                        preview,
                        targetAttrName: 'data-bulk-source-uri',
                        targetAttrValue: sourceUri
                      }).replace('knowledge-record ', 'knowledge-record bulk-picker-record ');
                    })
                    .join('')
                : `<p class="empty-note">${state.bulkQuerySourceSearch.trim() ? '검색 결과가 없습니다.' : '문서가 없습니다.'}</p>`
            }
          </div>
        </div>
      </section>
    </div>
  `;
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

  renderBulkQueryStageSummary({
    tabLabel: '대량 조회',
    selectionLabel: currentBulkQueryScopeUsesSelection()
      ? `${formatNumber(selectionCount)}개 선택`
      : `전체 ${formatNumber(allDocCount)}개`,
    hasSelection: state.bulkQueryScope === 'all_sources' ? allDocCount > 0 : selectionCount > 0,
    resultLabel: bulkResult ? `결과 ${formatNumber(bulkResult?.stats?.accepted_rows || 0)}개` : `최근 실행 ${formatNumber(recentResults.length)}건`,
    jobLabel: formatNumber(activeJobCount()),
    jobCount: activeJobCount()
  });
}

function renderKnowledgeWorkbench() {
  const sidebar = document.getElementById('knowledgeSidebar');
  const detail = document.getElementById('knowledgeDetail');
  if (!sidebar || !detail) return;
  if (!new Set(['docs', 'code']).has(String(state.knowledgeTab || ''))) {
    state.knowledgeTab = 'docs';
  }

  document.querySelectorAll('[data-knowledge-tab]').forEach((button) => {
    const active = button.dataset.knowledgeTab === state.knowledgeTab;
    button.classList.toggle('active', active);
    button.classList.toggle('secondary', !active);
  });

  if (state.knowledgeTab === 'docs') {
    const docs = filteredDocSources();
    const selected = selectedDocSource();
    const totalDocs = Array.isArray(state.docSources) ? state.docSources.length : 0;
    const docLibraryCopy = state.knowledgeDocSearch.trim()
      ? `검색 결과 ${formatNumber(docs.length)}개 / 전체 ${formatNumber(totalDocs)}개`
      : `전체 ${formatNumber(totalDocs)}개 문서를 한곳에서 관리합니다.`;
    sidebar.innerHTML = `
      <div class="knowledge-column-stack knowledge-library-stack">
        <section class="knowledge-rail-panel knowledge-library-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">DOCUMENTS</p>
              <h3>문서 라이브러리</h3>
            </div>
            <span class="pill subtle">${esc(`${docs.length}개`)}</span>
          </div>
          <p class="panel-copy knowledge-section-copy">${esc(docLibraryCopy)}</p>
          <label class="field knowledge-search-field">
            <span>문서 검색</span>
            <input id="knowledgeDocSearch" placeholder="제목, 원본 위치, 태그 검색" value="${escAttr(state.knowledgeDocSearch)}" />
          </label>
        </section>

        <section class="knowledge-collection knowledge-list-section">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">LIBRARY</p>
              <h3>저장된 문서</h3>
            </div>
            <span class="pill subtle">${esc(`${docs.length}/${totalDocs}`)}</span>
          </div>
          <div class="knowledge-record-list">
            ${
              docs.length
                ? docs
                    .map((row) =>
                      renderKnowledgeRecordRow({
                        active: String(row.source_uri || '') === String(state.selectedDocSourceUri || ''),
                        targetAttrName: 'data-doc-source-uri',
                        targetAttrValue: row.source_uri,
                        kicker: docSourceTypeLabel(row.source_type),
                        title: row.title || row.source_uri,
                        sub: userFacingDocSourceUri(row.source_uri) || '직접 입력 문서',
                        meta: safeDateLabel(row.updated_at) || '업데이트 시각 없음',
                        preview: row.preview_text || '',
                        badges: row.reindex_required ? [{ label: '재색인 필요', tone: 'warning' }] : [],
                        indicatorTone: row.reindex_required ? 'warning' : ''
                      })
                    )
                    .join('')
                : `<p class="empty-note">${state.knowledgeDocSearch.trim() ? '검색 결과가 없습니다.' : '문서가 아직 없습니다.'}</p>`
            }
          </div>
        </section>
      </div>
    `;

    detail.innerHTML = selected
      ? `
          <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card">
            <div class="knowledge-detail-frame">
              <div class="knowledge-detail-scroll">
                <div class="knowledge-detail-topbar">
                  ${renderKnowledgeMobileBackButton()}
                  <span class="pill subtle">${esc(docSourceTypeLabel(selected.source_type))}</span>
                </div>
                <div class="knowledge-editor-head">
                  <div>
                    <p class="eyebrow">DOCUMENT DETAIL</p>
                    <h2>${esc(selected.title || selected.source_uri)}</h2>
                    <p class="panel-copy knowledge-editor-copy">${esc(
                      selected.content_editable
                        ? '텍스트 문서는 제목, 태그, 본문을 바로 수정할 수 있습니다.'
                        : '파일과 URL 문서는 제목과 태그를 수정하고, 필요하면 원본에서 다시 수집합니다.'
                    )}</p>
                  </div>
                </div>
                <div class="knowledge-detail-meta-row">
                  <span class="knowledge-meta-pill">${esc(docSourceTypeLabel(selected.source_type))}</span>
                  <span class="knowledge-meta-pill">${esc(safeDateLabel(selected.updated_at) || '업데이트 시각 없음')}</span>
                  <span class="knowledge-meta-pill">${esc(userFacingDocSourceUri(selected.source_uri) || '직접 입력 문서')}</span>
                </div>
                ${
                  selected.reindex_required
                    ? `
                      <span class="notice warning">현재 검색 설정과 문서 인덱스가 다릅니다. ${esc(selected.index_stale_reason || '재색인이 필요합니다.')}</span>
                    `
                    : ''
                }
                <section class="knowledge-analysis-highlight">
                  <div class="knowledge-analysis-head">
                    <div>
                      <p class="eyebrow">AUTO ANALYSIS</p>
                      <h3>자동 정리 결과</h3>
                    </div>
                    <button type="button" class="secondary slim-btn" data-doc-analysis-run="selected">다시 정리</button>
                  </div>
                  ${
                    selected.analysis_summary
                      ? `
                        <p class="panel-copy knowledge-analysis-copy">${esc(selected.analysis_summary)}</p>
                        <div class="field-grid two">
                          <label class="field knowledge-inline-tags">
                            <span>분석 태그</span>
                            <div class="toolbar wrap">${renderValuePills(selected.analysis_tags || [])}</div>
                          </label>
                          <label class="field knowledge-inline-tags">
                            <span>주제</span>
                            <div class="toolbar wrap">${renderValuePills(selected.analysis_topics || [])}</div>
                          </label>
                        </div>
                      `
                      : `
                        <p class="empty-note">이 문서에는 아직 자동 정리 결과가 없습니다.</p>
                      `
                  }
                </section>
                <div class="field-grid two">
                  <label class="field">
                    <span>문서 제목</span>
                    <input id="docDetailTitle" value="${escAttr(selected.title)}" />
                  </label>
                  ${renderChipInputField({
                    id: 'docDetailTags',
                    label: '태그',
                    value: selected.tags || [],
                    placeholder: '태그 없음',
                    editorPlaceholder: '태그 입력 후 Enter',
                    kind: 'tag'
                  })}
                </div>
                <label class="field knowledge-body-field knowledge-flex-field">
                  <span>${selected.content_editable ? '문서 본문' : '문서 미리보기'}</span>
                  <textarea id="docDetailContent" ${selected.content_editable ? '' : 'readonly'}>${esc(selected.content || '')}</textarea>
                </label>
                <details class="knowledge-advanced-details-panel">
                  <summary>고급 정보 보기</summary>
                  <div class="knowledge-advanced-grid">
                    <article class="knowledge-advanced-fact">
                      <span>원본</span>
                      <strong>${esc(userFacingDocSourceUri(selected.source_uri) || '직접 입력 문서')}</strong>
                    </article>
                    <article class="knowledge-advanced-fact">
                      <span>색인 조각</span>
                      <strong>${esc(`상위 ${selected.parent_chunks || 0}개 · 세부 ${selected.child_chunks || 0}개`)}</strong>
                    </article>
                  </div>
                </details>
              </div>
              <div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions">
                <button type="button" data-doc-save="${escAttr(selected.source_uri)}">저장</button>
                ${
                  selected.reindex_required
                    ? `<button type="button" class="secondary" data-doc-reindex="${escAttr(selected.source_uri)}">현재 설정으로 재색인</button>`
                    : ''
                }
                ${
                  selected.refresh_supported
                    ? `<button type="button" class="secondary" data-doc-refresh="${escAttr(selected.source_uri)}">원본에서 다시 수집</button>`
                    : ''
                }
                <button type="button" class="danger" data-doc-delete="${escAttr(selected.source_uri)}">삭제</button>
              </div>
            </div>
          </article>
        `
      : `
          <div class="knowledge-empty-state">
            <p class="eyebrow">DOCUMENT DETAIL</p>
            <h2>문서를 선택하세요</h2>
            <p class="panel-copy">왼쪽 라이브러리에서 문서를 고르면 여기서 바로 수정하거나 삭제할 수 있습니다.</p>
            <div class="toolbar wrap">
              <button type="button" data-knowledge-open-modal="docs">문서 추가</button>
            </div>
          </div>
        `;
    const stageBody = document.querySelector('.knowledge-stage-body');
    if (stageBody) {
      stageBody.dataset.mobilePane = currentKnowledgeMobilePane(Boolean(selected));
    }
    return;
  }

  const manualEntries = filteredManualCodeEntries();
  const repos = filteredIndexedRepos();
  const selectedManual = selectedManualCodeEntry();
  const selectedRepo = selectedIndexedRepo();
  const showManualDetail = state.selectedCodeKind !== 'repo' && selectedManual;
  const showRepoDetail = state.selectedCodeKind === 'repo' && selectedRepo;
  const totalManualEntries = Array.isArray(state.manualCodeEntries) ? state.manualCodeEntries.length : 0;
  const totalRepos = Array.isArray(state.indexedRepos) ? state.indexedRepos.length : 0;
  const codeItems = [
    ...manualEntries.map((row) => ({
      key: `manual:${row.entry_id}`,
      active:
        state.selectedCodeKind !== 'repo' &&
        String(row.entry_id || '') === String(state.selectedManualCodeEntryId || ''),
      kicker: codeLanguageDisplayLabel(row.language || 'text'),
      title: row.path,
      meta: safeDateLabel(row.updated_at) || '업데이트 시각 없음',
      preview: row.preview_text || '',
      badges: row.reindex_required ? [{ label: '재색인 필요', tone: 'warning' }] : [],
      indicatorTone: row.reindex_required ? 'warning' : ''
    })),
    ...repos.map((row) => ({
      key: `repo:${row.repo_root}`,
      active:
        state.selectedCodeKind === 'repo' &&
        String(row.repo_root || '') === String(state.selectedRepoRoot || ''),
      kicker: '레포 인덱스',
      title: row.repo_root,
      meta: `${knowledgeFileCountLabel(row.file_count || 0)} · ${safeDateLabel(row.updated_at)}`,
      preview: (row.sample_files || []).join(', ') || '샘플 파일 없음',
      badges: row.reindex_required ? [{ label: '재색인 필요', tone: 'warning' }] : [],
      indicatorTone: row.reindex_required ? 'warning' : ''
    }))
  ].sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'ko'));
  const codeLibraryCopy = state.knowledgeCodeSearch.trim()
    ? `검색 결과 ${formatNumber(codeItems.length)}개 / 전체 ${formatNumber(totalManualEntries + totalRepos)}개`
    : `수동 코드 ${formatNumber(totalManualEntries)}개 · 레포 인덱스 ${formatNumber(totalRepos)}개`;

  sidebar.innerHTML = `
    <div class="knowledge-column-stack knowledge-library-stack">
      <section class="knowledge-rail-panel knowledge-library-panel">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">CODE</p>
            <h3>코드 라이브러리</h3>
          </div>
          <span class="pill subtle">${esc(`${codeItems.length}개`)}</span>
        </div>
        <p class="panel-copy knowledge-section-copy">${esc(codeLibraryCopy)}</p>
        <label class="field knowledge-search-field">
          <span>코드 검색</span>
          <input id="knowledgeCodeSearch" placeholder="파일 경로, 심볼, 레포 검색" value="${escAttr(state.knowledgeCodeSearch)}" />
        </label>
      </section>

      <section class="knowledge-collection knowledge-list-section">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">LIBRARY</p>
            <h3>저장된 코드 항목</h3>
          </div>
          <span class="pill subtle">${esc(`${codeItems.length}/${totalManualEntries + totalRepos}`)}</span>
        </div>
        <div class="knowledge-record-list">
          ${
            codeItems.length
              ? codeItems
                .map((row) =>
                  renderKnowledgeRecordRow({
                    active: row.active,
                    targetAttrName: 'data-code-library-key',
                    targetAttrValue: row.key,
                    kicker: row.kicker,
                    title: row.title,
                    meta: row.meta,
                    preview: row.preview,
                    badges: row.badges,
                    indicatorTone: row.indicatorTone
                  })
                )
                .join('')
              : `<p class="empty-note">${state.knowledgeCodeSearch.trim() ? '검색 결과가 없습니다.' : '저장된 코드가 없습니다.'}</p>`
          }
        </div>
      </section>
    </div>
  `;

  if (showManualDetail) {
    detail.innerHTML = `
      <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card">
        <div class="knowledge-detail-frame">
          <div class="knowledge-detail-scroll">
            <div class="knowledge-detail-topbar">
              ${renderKnowledgeMobileBackButton()}
              <span class="pill subtle">${esc(codeLanguageDisplayLabel(showManualDetail.language || 'text'))}</span>
            </div>
            <div class="knowledge-editor-head">
              <div>
                <p class="eyebrow">MANUAL CODE</p>
                <h2>${esc(showManualDetail.path || '수동 코드 편집')}</h2>
                <p class="panel-copy knowledge-editor-copy">직접 저장한 스니펫을 수정하면 코드 KB에 즉시 반영됩니다.</p>
              </div>
            </div>
            <div class="knowledge-detail-meta-row">
              <span class="knowledge-meta-pill">${esc(codeLanguageDisplayLabel(showManualDetail.language || 'text'))}</span>
              <span class="knowledge-meta-pill">${esc(safeDateLabel(showManualDetail.updated_at) || '업데이트 시각 없음')}</span>
              <span class="knowledge-meta-pill">${esc(showManualDetail.path || 'path 없음')}</span>
            </div>
            ${
              showManualDetail.reindex_required
                ? `
                  <span class="notice warning">현재 검색 설정과 코드 인덱스가 다릅니다. ${esc(showManualDetail.index_stale_reason || '재색인이 필요합니다.')}</span>
                `
                : ''
            }
            <div class="field-grid two">
              <label class="field">
                <span>파일 경로</span>
                <input id="codeDetailPath" value="${escAttr(showManualDetail.path)}" />
              </label>
              ${renderCodeLanguageSelect('codeDetailLanguage', showManualDetail.language)}
              ${renderChipInputField({
                id: 'codeDetailSymbols',
                label: '심볼 키워드',
                value: showManualDetail.symbols,
                placeholder: '심볼 없음',
                editorPlaceholder: '심볼 입력 후 Enter',
                className: 'two-col',
                kind: 'symbol'
              })}
            </div>
            <label class="field knowledge-body-field knowledge-flex-field">
              <span>코드 스니펫</span>
              <textarea id="codeDetailSnippet">${esc(showManualDetail.snippet)}</textarea>
            </label>
            <details class="knowledge-advanced-details-panel">
              <summary>고급 정보 보기</summary>
              <div class="knowledge-advanced-grid">
                <article class="knowledge-advanced-fact">
                  <span>라인 범위</span>
                  <strong>${esc(`${showManualDetail.start_line}-${showManualDetail.end_line}`)}</strong>
                </article>
                <article class="knowledge-advanced-fact">
                  <span>심볼 수</span>
                  <strong>${esc(String(parseDelimitedValues(showManualDetail.symbols, 48).length))}</strong>
                </article>
              </div>
            </details>
          </div>
          <div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions">
            <button type="button" data-code-save="${escAttr(showManualDetail.entry_id)}">저장</button>
            ${
              showManualDetail.reindex_required
                ? `<button type="button" class="secondary" data-code-reindex="${escAttr(showManualDetail.entry_id)}">현재 설정으로 재색인</button>`
                : ''
            }
            <button type="button" class="danger" data-code-delete="${escAttr(showManualDetail.entry_id)}">삭제</button>
          </div>
        </div>
      </article>
    `;
  } else if (showRepoDetail) {
    detail.innerHTML = `
      <article class="knowledge-editor-panel knowledge-editor-canvas knowledge-detail-card">
        <div class="knowledge-detail-frame">
          <div class="knowledge-detail-scroll">
            <div class="knowledge-detail-topbar">
              ${renderKnowledgeMobileBackButton()}
              <span class="pill subtle">${esc(knowledgeFileCountLabel(showRepoDetail.file_count || 0))}</span>
            </div>
            <div class="knowledge-editor-head">
              <div>
                <p class="eyebrow">REPOSITORY</p>
                <h2>${esc(showRepoDetail.repo_root)}</h2>
                <p class="panel-copy knowledge-editor-copy">레포 인덱스는 조각을 직접 수정하지 않고, 다시 인덱싱하거나 제거하는 방식으로 관리합니다.</p>
              </div>
            </div>
            <div class="knowledge-detail-meta-row">
              <span class="knowledge-meta-pill">${esc(knowledgeFileCountLabel(showRepoDetail.file_count || 0))}</span>
              <span class="knowledge-meta-pill">${esc(safeDateLabel(showRepoDetail.updated_at) || '업데이트 시각 없음')}</span>
              <span class="knowledge-meta-pill">${esc(showRepoDetail.repo_root)}</span>
            </div>
            ${
              showRepoDetail.reindex_required
                ? `
                  <span class="notice warning">현재 검색 설정과 레포 인덱스가 다릅니다. ${esc(showRepoDetail.index_stale_reason || '전체 재인덱싱이 필요합니다.')}</span>
                `
                : ''
            }
            <section class="knowledge-analysis-highlight muted">
              <div class="knowledge-analysis-head">
                <div>
                  <p class="eyebrow">INDEX STATUS</p>
                  <h3>레포 인덱스 상태</h3>
                </div>
              </div>
              <p class="panel-copy knowledge-analysis-copy">${esc(
                showRepoDetail.reindex_required
                  ? '현재 인덱스가 설정과 어긋나 있습니다. 필요하면 빠른 인덱싱이나 전체 재인덱싱을 실행하세요.'
                  : '현재 인덱스는 최신 상태입니다. 새 파일이 늘었거나 큰 변경이 있으면 다시 인덱싱하세요.'
              )}</p>
            </section>
            <details class="knowledge-advanced-details-panel" open>
              <summary>파일 목록 보기</summary>
              <div class="knowledge-advanced-grid">
                <article class="knowledge-advanced-fact">
                  <span>레포 경로</span>
                  <strong>${esc(showRepoDetail.repo_root)}</strong>
                </article>
                <article class="knowledge-advanced-fact">
                  <span>색인 조각</span>
                  <strong>${esc(knowledgeChunkCountLabel(showRepoDetail.chunk_count || 0))}</strong>
                </article>
              </div>
              <div class="knowledge-sample-file-shell">
                ${
                  Array.isArray(showRepoDetail.sample_files) && showRepoDetail.sample_files.length
                    ? showRepoDetail.sample_files.map((file) => `<span class="knowledge-sample-file">${esc(file)}</span>`).join('')
                    : '<span class="empty-note">샘플 파일이 없습니다.</span>'
                }
              </div>
            </details>
          </div>
          <div class="toolbar wrap knowledge-detail-actions knowledge-sticky-actions">
            <button type="button" data-repo-reindex-quick="${escAttr(showRepoDetail.repo_root)}">빠른 인덱싱</button>
            <button type="button" class="secondary" data-repo-reindex-full="${escAttr(showRepoDetail.repo_root)}">전체 재인덱싱</button>
            <button type="button" class="danger" data-repo-delete="${escAttr(showRepoDetail.repo_root)}">인덱스 제거</button>
          </div>
        </div>
      </article>
    `;
  } else {
    detail.innerHTML = `
      <div class="knowledge-empty-state">
        <p class="eyebrow">CODE DETAIL</p>
        <h2>코드 항목을 선택하세요</h2>
        <p class="panel-copy">왼쪽 라이브러리에서 수동 코드나 레포 인덱스를 선택하면 여기서 관리할 수 있습니다.</p>
        <div class="toolbar wrap">
          <button type="button" data-knowledge-open-modal="code">코드 추가</button>
        </div>
      </div>
    `;
  }

  const hasCodeSelection = Boolean(showManualDetail || showRepoDetail);
  const stageBody = document.querySelector('.knowledge-stage-body');
  if (stageBody) {
    stageBody.dataset.mobilePane = currentKnowledgeMobilePane(hasCodeSelection);
  }
}

function renderKnowledgeModal() {
  const host = document.getElementById('knowledgeModalHost');
  if (!host) return;

  if (!state.knowledgeModalOpen) {
    host.innerHTML = '';
    return;
  }

  if (state.knowledgeModalKind === 'docs') {
    const ingestJob = activeDocIngestJob();
    const busy = Boolean(ingestJob);
    const disabledAttr = busy ? 'disabled' : '';
    host.innerHTML = `
      <div class="knowledge-modal-backdrop">
        <section class="knowledge-modal-card" role="dialog" aria-modal="true" aria-label="문서 추가">
          <div class="panel-head">
            <div>
              <p class="eyebrow">ADD DOCUMENT</p>
              <h2>문서 추가</h2>
              <p class="panel-copy">기본 화면은 목록만 유지하고, 문서 추가는 이 팝업에서 처리합니다.</p>
            </div>
            <button type="button" class="secondary slim-btn" data-knowledge-close-modal="button">닫기</button>
          </div>
          <div class="segmented-control compact">
            <button type="button" class="secondary" data-doc-compose-mode="text" ${disabledAttr}>직접 입력</button>
            <button type="button" class="secondary" data-doc-compose-mode="file" ${disabledAttr}>파일</button>
            <button type="button" class="secondary" data-doc-compose-mode="url" ${disabledAttr}>URL</button>
          </div>
          <div class="knowledge-modal-body">
            ${busy ? renderDocIngestActivityCard(ingestJob) : ''}
            ${
              state.docComposerMode === 'text'
                ? `
                  <div class="stack">
                    <div class="field-grid two">
                      <label class="field">
                        <span>문서 제목</span>
                        <input id="docCreateTitle" placeholder="예: 팀 운영 가이드" ${disabledAttr} />
                      </label>
                      ${renderChipInputField({
                        id: 'docCreateTags',
                        label: '태그',
                        value: '',
                        placeholder: '태그 없음',
                        editorPlaceholder: '예: ops',
                        kind: 'tag',
                        disabled: busy
                      })}
                    </div>
                    <label class="field knowledge-body-field knowledge-modal-editor-field">
                      <span>텍스트 / Markdown</span>
                      <textarea id="docCreateText" placeholder="붙여넣은 문서를 바로 저장합니다." ${disabledAttr}></textarea>
                    </label>
                    <div class="toolbar wrap">
                      <button type="button" data-doc-create="text" ${disabledAttr}>문서 저장</button>
                      <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                    </div>
                  </div>
                `
                : state.docComposerMode === 'file'
                  ? `
                    <div class="stack">
                      <div class="field-grid two">
                        <label class="field two-col">
                          <span>파일 경로</span>
                          <input id="docCreateFilePath" value="./README.md" ${disabledAttr} />
                        </label>
                        <label class="field">
                          <span>표시 제목</span>
                          <input id="docCreateFileTitle" placeholder="비워두면 파일명 사용" ${disabledAttr} />
                        </label>
                        ${renderChipInputField({
                          id: 'docCreateFileTags',
                          label: '태그',
                          value: '',
                          placeholder: '태그 없음',
                          editorPlaceholder: '예: onboarding',
                          kind: 'tag',
                          disabled: busy
                        })}
                      </div>
                      <div class="toolbar wrap">
                        <button type="button" data-doc-create="file" ${disabledAttr}>파일 수집</button>
                        <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                      </div>
                    </div>
                  `
                  : `
                    <div class="stack">
                      <div class="field-grid two">
                        <label class="field two-col">
                          <span>URL</span>
                          <input id="docCreateUrl" value="https://example.com/robots.txt" ${disabledAttr} />
                        </label>
                        <label class="field">
                          <span>표시 제목</span>
                          <input id="docCreateUrlTitle" placeholder="비워두면 URL 사용" ${disabledAttr} />
                        </label>
                        ${renderChipInputField({
                          id: 'docCreateUrlTags',
                          label: '태그',
                          value: '',
                          placeholder: '태그 없음',
                          editorPlaceholder: '예: faq',
                          kind: 'tag',
                          disabled: busy
                        })}
                      </div>
                      <div class="toolbar wrap">
                        <button type="button" data-doc-create="url" ${disabledAttr}>URL 수집</button>
                        <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                      </div>
                    </div>
                  `
            }
          </div>
        </section>
      </div>
    `;
    document.querySelectorAll('[data-doc-compose-mode]').forEach((button) => {
      const active = button.dataset.docComposeMode === state.docComposerMode;
      button.classList.toggle('active', active);
      button.classList.toggle('secondary', !active);
    });
    return;
  }

  const codeIndexJob = activeCodeIndexJob();
  const codeIndexBusy = Boolean(codeIndexJob);
  const codeDisabledAttr = codeIndexBusy ? 'disabled' : '';
  host.innerHTML = `
    <div class="knowledge-modal-backdrop">
      <section class="knowledge-modal-card" role="dialog" aria-modal="true" aria-label="코드 추가">
          <div class="panel-head">
          <div>
            <p class="eyebrow">ADD CODE</p>
            <h2>코드 추가</h2>
            <p class="panel-copy">수동 코드 조각을 저장하거나 레포 인덱싱을 시작할 수 있습니다.</p>
          </div>
          <button type="button" class="secondary slim-btn" data-knowledge-close-modal="button">닫기</button>
        </div>
        <div class="segmented-control compact">
          <button type="button" class="secondary" data-code-compose-mode="manual">직접 입력</button>
          <button type="button" class="secondary" data-code-compose-mode="repo" ${codeDisabledAttr}>레포</button>
        </div>
        <div class="knowledge-modal-body">
          ${codeIndexBusy ? renderCodeIndexActivityCard(codeIndexJob) : ''}
          ${
            state.codeComposerMode === 'manual'
              ? `
                <div class="stack">
                  <div class="field-grid two">
                    <label class="field">
                      <span>파일 경로</span>
                      <input id="codeCreatePath" value="src/provider.js" />
                    </label>
                    ${renderCodeLanguageSelect('codeCreateLanguage', 'javascript')}
                    ${renderChipInputField({
                      id: 'codeCreateSymbols',
                      label: '심볼 키워드',
                      value: 'provider key read',
                      placeholder: '심볼 없음',
                      editorPlaceholder: '예: provider',
                      className: 'two-col',
                      kind: 'symbol',
                      disabled: codeIndexBusy
                    })}
                  </div>
                  <label class="field knowledge-body-field knowledge-modal-editor-field">
                    <span>코드 스니펫</span>
                    <textarea id="codeCreateSnippet" placeholder="정확히 넣고 싶은 코드를 직접 저장합니다."></textarea>
                  </label>
                  <div class="toolbar wrap">
                    <button type="button" data-code-create="manual">코드 저장</button>
                    <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                  </div>
                </div>
              `
              : `
                <div class="stack">
                  <label class="field">
                    <span>레포 루트</span>
                    <input id="repoCreateRoot" value="." ${codeDisabledAttr} />
                  </label>
                  <div class="toolbar wrap">
                    <button type="button" data-code-create="repo-quick" ${codeDisabledAttr}>빠른 인덱싱</button>
                    <button type="button" class="secondary" data-code-create="repo-full" ${codeDisabledAttr}>전체 재인덱싱</button>
                    <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                  </div>
                </div>
              `
          }
        </div>
      </section>
    </div>
  `;
  document.querySelectorAll('[data-code-compose-mode]').forEach((button) => {
    const active = button.dataset.codeComposeMode === state.codeComposerMode;
    button.classList.toggle('active', active);
    button.classList.toggle('secondary', !active);
  });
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
  setValue('workspaceModelSelect', state.model);
  setChecked('sessionRagEnabled', state.ragEnabled);
  setChecked('sessionStream', state.stream);
  setValue('sessionDocTopK', state.docTopK);
  setValue('sessionCodeTopK', state.codeTopK);
  setValue('sessionDocTopKRange', state.docTopK);
  setValue('sessionCodeTopKRange', state.codeTopK);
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
  setValue('adminDocTopKDefault', cfg.rag?.docTopKDefault || 8);
  setValue('adminCodeTopKDefault', cfg.rag?.codeTopKDefault || 8);
  setValue('adminContextMaxCharsTotal', cfg.rag?.contextMaxCharsTotal || 24000);
  setValue('adminContextDocsMaxChars', cfg.rag?.contextDocsMaxChars || 14000);
  setValue('adminContextCodeMaxChars', cfg.rag?.contextCodeMaxChars || 10000);
  setValue('adminEmbeddingProvider', cfg.rag?.embeddingProvider || 'builtin_nomic');
  setValue('adminEmbeddingModel', cfg.rag?.embeddingModel || 'nomic-ai/nomic-embed-text-v1.5');
  setValue('adminEmbeddingFallbackPolicy', cfg.rag?.embeddingFallbackPolicy || 'fallback_to_builtin');
  setValue('adminContextualizationProvider', cfg.rag?.contextualizationProvider || 'heuristic');
  setValue('adminContextualizationModel', cfg.rag?.contextualizationModel || 'heuristic-contextualizer-v1');
  setChecked('adminRerankerEnabled', cfg.rag?.rerankerEnabled ?? true);
  setValue('adminRerankerProvider', cfg.rag?.rerankerProvider || 'openai_compatible');
  setValue('adminRerankerModel', cfg.rag?.rerankerModel || '');
  setValue('adminRerankerFallbackPolicy', cfg.rag?.rerankerFallbackPolicy || 'fallback_to_heuristic');
  setValue('adminRerankCandidateCount', cfg.rag?.rerankCandidateCount || 60);
  setValue('adminFinalContextChunkCount', cfg.rag?.finalContextChunkCount || 12);
  setChecked('adminReversePacking', cfg.rag?.reversePacking ?? true);
  setValue('adminSourceDiversityCap', cfg.rag?.sourceDiversityCap || 2);
  setValue('adminQueryExpansionMode', cfg.rag?.queryExpansionMode || 'selective');
  setValue('adminQueryExpansionProvider', cfg.rag?.queryExpansionProvider || 'openai_compatible');
  setValue('adminQueryExpansionModel', cfg.rag?.queryExpansionModel || '');
  setValue('adminQueryExpansionFallbackPolicy', cfg.rag?.queryExpansionFallbackPolicy || 'fallback_to_heuristic');
  setChecked('adminAgenticAnalysisEnabled', cfg.rag?.agenticAnalysisEnabled ?? true);
  setValue('adminAgenticAnalysisMode', cfg.rag?.agenticAnalysisMode || 'manual_only');
  setValue('adminAgenticAnalysisModel', cfg.rag?.agenticAnalysisModel || '');
  setValue('adminAgenticAnalysisMaxSteps', cfg.rag?.agenticAnalysisMaxSteps || 6);
  setValue('adminAgenticAnalysisMaxSources', cfg.rag?.agenticAnalysisMaxSources || 40);
  setValue('adminAgenticAnalysisParallelReads', cfg.rag?.agenticAnalysisParallelReads || 4);
  setValue('adminAgenticAnalysisMaxFollowups', cfg.rag?.agenticAnalysisMaxFollowups || 2);
  setValue('adminAgenticAnalysisWritebackMode', cfg.rag?.agenticAnalysisWritebackMode || 'both');
  setChecked('adminAgenticAnalysisEnableGlobalSummary', cfg.rag?.agenticAnalysisEnableGlobalSummary ?? true);
  setChecked('adminAgenticAnalysisEnableDedup', cfg.rag?.agenticAnalysisEnableDedup ?? true);
  setChecked('adminAgenticAnalysisEnableEntities', cfg.rag?.agenticAnalysisEnableEntities ?? true);
  setChecked('adminAgenticAnalysisEnableTopics', cfg.rag?.agenticAnalysisEnableTopics ?? true);

  setValue('adminDocStoreMode', cfg.docIngest?.docStoreMode || 'lancedb_required');
  setValue('adminUrlMaxBytes', bytesToAdminMegabytes(cfg.docIngest?.urlMaxBytes, 20 * BYTES_PER_MB));
  setValue('adminRedirectLimit', cfg.docIngest?.redirectLimit || 5);
  setValue('adminConnectTimeoutMs', cfg.docIngest?.connectTimeoutMs || 5000);
  setValue('adminReadTimeoutMs', cfg.docIngest?.readTimeoutMs || 30000);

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
  cfg.docIngest = cfg.docIngest || {};
  cfg.logging = cfg.logging || {};

  cfg.upstream.baseUrl = document.getElementById('adminBaseUrl').value.trim();
  cfg.upstream.profileId = String(cfg.upstream.profileId || 'default').trim() || 'default';
  cfg.upstream.model = document.getElementById('adminModelSelect').value.trim();
  cfg.upstream.modelMeta = normalizeStoredModelMeta(findAdminModelRecord(cfg.upstream.model));

  cfg.provider.upstreamTimeoutMs = ensurePositiveInt(document.getElementById('adminUpstreamTimeoutMs').value, 'Upstream Timeout', 60000);

  cfg.rag.enabledDefault = Boolean(document.getElementById('adminRagEnabledDefault').checked);
  cfg.rag.docTopKDefault = ensurePositiveInt(document.getElementById('adminDocTopKDefault').value, '문서 Top-K', 8);
  cfg.rag.codeTopKDefault = ensurePositiveInt(document.getElementById('adminCodeTopKDefault').value, '코드 Top-K', 8);
  cfg.rag.contextMaxCharsTotal = ensurePositiveInt(document.getElementById('adminContextMaxCharsTotal').value, '총 컨텍스트 예산', 24000);
  cfg.rag.contextDocsMaxChars = ensurePositiveInt(document.getElementById('adminContextDocsMaxChars').value, '문서 컨텍스트 예산', 14000);
  cfg.rag.contextCodeMaxChars = ensurePositiveInt(document.getElementById('adminContextCodeMaxChars').value, '코드 컨텍스트 예산', 10000);
  cfg.rag.embeddingProvider = document.getElementById('adminEmbeddingProvider').value.trim() || 'builtin_nomic';
  cfg.rag.embeddingModel = document.getElementById('adminEmbeddingModel').value.trim() || 'nomic-ai/nomic-embed-text-v1.5';
  cfg.rag.embeddingFallbackPolicy = document.getElementById('adminEmbeddingFallbackPolicy').value.trim() || 'fallback_to_builtin';
  cfg.rag.contextualizationProvider = document.getElementById('adminContextualizationProvider').value.trim() || 'heuristic';
  cfg.rag.contextualizationModel = document.getElementById('adminContextualizationModel').value.trim() || 'heuristic-contextualizer-v1';
  cfg.rag.rerankerEnabled = Boolean(document.getElementById('adminRerankerEnabled').checked);
  cfg.rag.rerankerProvider = document.getElementById('adminRerankerProvider').value.trim() || 'openai_compatible';
  cfg.rag.rerankerModel = document.getElementById('adminRerankerModel').value.trim();
  cfg.rag.rerankerFallbackPolicy = document.getElementById('adminRerankerFallbackPolicy').value.trim() || 'fallback_to_heuristic';
  cfg.rag.rerankCandidateCount = ensurePositiveInt(document.getElementById('adminRerankCandidateCount').value, 'Rerank Candidate Count', 60);
  cfg.rag.finalContextChunkCount = ensurePositiveInt(document.getElementById('adminFinalContextChunkCount').value, 'Final Context Chunk Count', 12);
  cfg.rag.reversePacking = Boolean(document.getElementById('adminReversePacking').checked);
  cfg.rag.sourceDiversityCap = ensurePositiveInt(document.getElementById('adminSourceDiversityCap').value, 'Source Diversity Cap', 2);
  cfg.rag.queryExpansionMode = document.getElementById('adminQueryExpansionMode').value.trim() || 'selective';
  cfg.rag.queryExpansionProvider = document.getElementById('adminQueryExpansionProvider').value.trim() || 'openai_compatible';
  cfg.rag.queryExpansionModel = document.getElementById('adminQueryExpansionModel').value.trim();
  cfg.rag.queryExpansionFallbackPolicy = document.getElementById('adminQueryExpansionFallbackPolicy').value.trim() || 'fallback_to_heuristic';
  cfg.rag.agenticAnalysisEnabled = Boolean(document.getElementById('adminAgenticAnalysisEnabled').checked);
  cfg.rag.agenticAnalysisMode = document.getElementById('adminAgenticAnalysisMode').value.trim() || 'manual_only';
  cfg.rag.agenticAnalysisModel = document.getElementById('adminAgenticAnalysisModel').value.trim();
  cfg.rag.agenticAnalysisMaxSteps = ensurePositiveInt(document.getElementById('adminAgenticAnalysisMaxSteps').value, 'Analysis Max Steps', 6);
  cfg.rag.agenticAnalysisMaxSources = ensurePositiveInt(document.getElementById('adminAgenticAnalysisMaxSources').value, 'Analysis Max Sources', 40);
  cfg.rag.agenticAnalysisParallelReads = ensurePositiveInt(document.getElementById('adminAgenticAnalysisParallelReads').value, 'Analysis Parallel Reads', 4);
  cfg.rag.agenticAnalysisMaxFollowups = ensurePositiveInt(document.getElementById('adminAgenticAnalysisMaxFollowups').value, 'Analysis Max Followups', 2, 0);
  cfg.rag.agenticAnalysisWritebackMode = document.getElementById('adminAgenticAnalysisWritebackMode').value.trim() || 'both';
  cfg.rag.agenticAnalysisEnableGlobalSummary = Boolean(document.getElementById('adminAgenticAnalysisEnableGlobalSummary').checked);
  cfg.rag.agenticAnalysisEnableDedup = Boolean(document.getElementById('adminAgenticAnalysisEnableDedup').checked);
  cfg.rag.agenticAnalysisEnableEntities = Boolean(document.getElementById('adminAgenticAnalysisEnableEntities').checked);
  cfg.rag.agenticAnalysisEnableTopics = Boolean(document.getElementById('adminAgenticAnalysisEnableTopics').checked);

  cfg.docIngest.docStoreMode = document.getElementById('adminDocStoreMode').value;
  cfg.docIngest.urlMaxBytes = ensureMegabytesToBytes(document.getElementById('adminUrlMaxBytes').value, 'URL Max Size', 20 * BYTES_PER_MB);
  cfg.docIngest.redirectLimit = ensurePositiveInt(document.getElementById('adminRedirectLimit').value, 'Redirect Limit', 5);
  cfg.docIngest.connectTimeoutMs = ensurePositiveInt(document.getElementById('adminConnectTimeoutMs').value, 'Connect Timeout', 5000);
  cfg.docIngest.readTimeoutMs = ensurePositiveInt(document.getElementById('adminReadTimeoutMs').value, 'Read Timeout', 30000);

  cfg.logging.level = document.getElementById('adminLogLevel').value;
  cfg.logging.rotateMaxBytes = ensureMegabytesToBytes(document.getElementById('adminLogRotateMaxBytes').value, 'Rotate Max Size', 20 * BYTES_PER_MB);
  cfg.logging.rotateMaxFiles = ensurePositiveInt(document.getElementById('adminLogRotateMaxFiles').value, 'Rotate Max Files', 5);

  if (Object.prototype.hasOwnProperty.call(cfg.upstream, 'token')) {
    delete cfg.upstream.token;
  }

  return cfg;
}

function buildPayload(messages, clientRequestId = '') {
  return {
    model: state.model,
    messages: Array.isArray(messages) ? messages : [],
    stream: state.stream,
    metadata: {
      rag: {
        enabled: state.ragEnabled,
        doc_top_k: Number(state.docTopK),
        code_top_k: Number(state.codeTopK)
      },
      kb_id: 'default',
      code_kb_id: 'default',
      thread_id: state.threadId,
      ...(clientRequestId ? { client_request_id: clientRequestId } : {})
    }
  };
}

async function submitChatWithCompactionFallback(text, streamRequestId, clientRequestId) {
  const attempts = buildChatAttempts(text);
  let lastOutput = null;

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index];
    if (index > 0) {
      showChatNotice(attempt.notice, 'warning');
      await nextPaintFrame();
    }

    const payload = buildPayload(attempt.messages, clientRequestId);
    if (streamRequestId) payload.streamRequestId = streamRequestId;

    const output = await window.appApi.testChat(payload);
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
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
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

async function refreshKbStats(options = {}) {
  const tasks = [
    window.appApi.kbStats(),
    window.appApi.listDocSources({ kbId: 'default' }),
    window.appApi.listManualCodeEntries({ codeKbId: 'default' }),
    window.appApi.listIndexedRepos({ codeKbId: 'default' })
  ];
  if (!options.skipAnalysisCatalog) {
    tasks.push(refreshAnalysisCatalog());
  }
  if (!options.skipBulkQueryCatalog) {
    tasks.push(refreshBulkQueryCatalog());
  }
  const [stats, docSources, manualCodeEntries, indexedRepos] = await Promise.all(tasks);
  state.kbStats = stats;
  state.docSources = Array.isArray(docSources) ? docSources : [];
  state.manualCodeEntries = Array.isArray(manualCodeEntries) ? manualCodeEntries : [];
  state.indexedRepos = Array.isArray(indexedRepos) ? indexedRepos : [];
  reconcileKnowledgeSelection();
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderBulkQuerySummary();
  renderBulkQuerySelectionPanel();
  renderWorkspaceSidebar();
  renderWorkspaceConversation();
  renderBulkQueryPickerModal();
  renderKnowledgeModal();
}

async function refreshTokenMeta() {
  const profileId = currentProfileId();
  state.tokenMeta = await window.appApi.upstreamTokenMeta({ profileId });
  renderTokenMeta();
}

async function refreshHistory(options = {}) {
  const [all, threads, meta] = await Promise.all([
    window.appApi.listHistory({ limit: 300 }),
    typeof window.appApi.listHistoryThreads === 'function' ? window.appApi.listHistoryThreads() : [],
    window.appApi.historyMeta()
  ]);
  state.historyMeta = meta;

  const groups = getThreadGroups(all || [], threads || []);
  const preferredThreadId = state.historyInitialized
    ? String(options.preferredThreadId || '').trim()
    : String(options.preferredThreadId || meta?.lastActiveThreadId || loadStoredActiveThreadId()).trim();
  state.threads = groups;
  state.threadId = resolveActiveThreadId(groups, preferredThreadId);
  state.historyInitialized = true;
  await persistActiveThreadId(state.threadId);
  const current = groups.find((row) => row.threadId === state.threadId);
  state.messages = current ? current.messages : [];

  renderWorkspaceSidebar();
  renderWorkspaceConversation({ forceScrollToBottom: Boolean(options.forceScrollToBottom) });
  renderOpsSummary();
  renderStatusSummary();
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
  await syncBulkQueryState();
  renderJobs();
  renderOpsSummary();
  renderDocIngestFeedback();
  if (state.knowledgeModalOpen && (activeDocIngestJob() || activeCodeIndexJob())) {
    renderKnowledgeModal();
  }
  setInfo('jobsRaw', state.jobs);
}

function clearPendingStream() {
  state.pendingMessages = [];
  state.activeStreamRequestId = '';
}

function beginPendingStream(promptText, streamEnabled) {
  const now = Date.now();
  state.pendingMessages = [{ role: 'user', content: promptText, created_at: now }];
  if (streamEnabled) {
    state.pendingMessages.push({ role: 'assistant', content: '', created_at: now + 1, streaming: true });
  }
  renderWorkspaceConversation({ forceScrollToBottom: true });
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
  renderWorkspaceConversation({ forceScrollToBottom: true });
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
  if (event.error) {
    showChatNotice(`스트림 파싱 경고: ${event.error}`, 'warning');
  }
}

async function sendChat() {
  if (state.sending) return;
  const promptEl = workspacePromptElement();
  if (!promptEl) return;
  const text = String(state.chatDraft || promptEl.value || '').trim();
  if (!text) return;

  state.model = (document.getElementById('workspaceModelSelect')?.value || state.model).trim() || fallbackModelId();
  renderModelSelect();

  const streamRequestId = state.stream ? `stream-${Date.now()}-${Math.random().toString(16).slice(2)}` : '';
  const clientRequestId = `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  state.activeChatRequestId = clientRequestId;
  state.activeStreamRequestId = streamRequestId;
  state.sending = true;
  state.cancelingChat = false;
  state.ragSearching = state.ragEnabled;
  promptEl.value = '';
  state.chatDraft = '';
  resizeWorkspacePrompt();
  beginPendingStream(text, Boolean(streamRequestId));
  showChatNotice(
    state.ragEnabled
      ? 'RAG 검색 중입니다...'
      : state.stream
        ? '스트리밍 응답을 준비 중입니다...'
        : '응답을 생성 중입니다...',
    state.ragEnabled ? 'warning' : 'neutral'
  );
  syncChatComposerState();

  try {
    const output = await submitChatWithCompactionFallback(text, streamRequestId, clientRequestId);

    state.ragSearching = false;
    renderStatusSummary();

    if (output?.status >= 200 && output?.status < 300) {
      if (!state.stream) {
        const assistantText = parseAssistantFromCompletion(output) || parseAssistantFromSse(output?.sse);
        showChatNotice(assistantText ? '응답을 받았습니다.' : '응답을 받았지만 텍스트가 비어 있습니다.', assistantText ? 'good' : 'warning');
      } else {
        showChatNotice('스트리밍 응답이 완료되었습니다.', 'good');
      }
      await refreshHistory({ forceScrollToBottom: true });
      clearPendingStream();
      renderWorkspaceConversation();
    } else {
      clearPendingStream();
      renderWorkspaceConversation();
      const message = output?.body?.error?.message || `HTTP ${output?.status || 'unknown'}`;
      showChatNotice(`요청 실패: ${message}`, 'danger');
    }
  } catch (err) {
    if (isChatAbortError(err)) {
      finalizeCanceledPendingChat();
      showChatNotice('응답 생성을 중단했습니다.', 'warning');
    } else {
      clearPendingStream();
      renderWorkspaceConversation();
      showChatNotice(`오류: ${err.message}`, 'danger');
    }
  } finally {
    releaseActiveChatRequest();
  }
}

async function runIngestAction(fn, options = {}) {
  try {
    const out = await fn();
    setInfo('ingestResult', out);
    showIngestNotice('작업이 성공적으로 제출되거나 완료되었습니다.', 'good');
    await Promise.all([refreshKbStats(), refreshJobs()]);
    if (options.closeKnowledgeModal) {
      state.knowledgeModalOpen = false;
      renderKnowledgeModal();
    }
  } catch (err) {
    showIngestNotice(`오류: ${err.message}`, 'danger');
    setInfo('ingestResult', `오류: ${err.message}`);
  }
}

async function startDocIngestJobFlow(mode, payload, options = {}) {
  const kindMap = {
    text: 'doc_ingest_text',
    file: 'doc_ingest_file',
    url: 'doc_ingest_url'
  };
  const initialStatusMap = {
    text: 'validating',
    file: 'validating',
    url: 'downloading'
  };
  const starters = {
    text: (body) => window.appApi.startDocIngestTextJob(body),
    file: (body) => window.appApi.startDocIngestFileJob(body),
    url: (body) => window.appApi.startDocIngestUrlJob(body)
  };

  const start = starters[mode];
  if (typeof start !== 'function') {
    throw new Error(`unsupported_doc_ingest_mode:${mode}`);
  }

  let jobId = '';
  try {
    const out = await start(payload);
    jobId = String(out?.job_id || '').trim();
    if (!jobId) throw new Error('doc_ingest_job_id_missing');

    state.activeDocIngestJobId = jobId;
    upsertTrackedJob({
      job_id: jobId,
      kind: kindMap[mode] || 'doc_ingest_text',
      payload: deepClone(payload),
      status: initialStatusMap[mode] || 'queued',
      phase: '',
      progress: null,
      stats: null,
      meta: null,
      error: '',
      result: null,
      created_at: Date.now(),
      updated_at: Date.now(),
      history: [{ at: Date.now(), status: initialStatusMap[mode] || 'queued' }]
    });

    showIngestNotice(`문서 추가 작업을 시작했습니다. job=${jobId}`, 'warning');
    setInfo('ingestResult', { job_id: jobId, mode, target: summarizeDocIngestTarget({ payload }) });
    renderDocIngestFeedback();
    renderKnowledgeModal();

    const finalJob = await waitForTrackedJob(jobId);
    await Promise.all([refreshKbStats(), refreshJobs()]);

    if (String(finalJob?.status || '') === 'completed') {
      const chunks = Number(finalJob?.result?.chunks || 0);
      const target = summarizeDocIngestTarget(finalJob);
      showIngestNotice(
        `문서 추가가 완료되었습니다. ${target} · ${formatNumber(chunks)} child chunks`,
        'good'
      );
      setInfo('ingestResult', finalJob.result || finalJob);
      if (options.closeKnowledgeModal) {
        state.knowledgeModalOpen = false;
        renderKnowledgeModal();
      }
      return finalJob;
    }

    if (String(finalJob?.status || '') === 'canceled') {
      showIngestNotice('문서 추가 작업이 취소되었습니다.', 'warning');
      setInfo('ingestResult', finalJob);
      return finalJob;
    }

    const message = String(finalJob?.error || 'doc_ingest_failed');
    showIngestNotice(`오류: ${message}`, 'danger');
    setInfo('ingestResult', finalJob);
    return finalJob;
  } catch (err) {
    showIngestNotice(`오류: ${err.message}`, 'danger');
    setInfo('ingestResult', `오류: ${err.message}`);
    return null;
  } finally {
    if (jobId && String(state.activeDocIngestJobId || '') === jobId) {
      state.activeDocIngestJobId = '';
    }
    renderDocIngestFeedback();
    if (state.knowledgeModalOpen) {
      renderKnowledgeModal();
    }
  }
}

async function startCodeIndexJobFlow(payload, options = {}) {
  let jobId = '';
  try {
    const out = await window.appApi.startCodeIndexRepoJob(payload);
    jobId = String(out?.job_id || '').trim();
    if (!jobId) throw new Error('code_index_job_id_missing');

    state.activeCodeIndexJobId = jobId;
    upsertTrackedJob({
      job_id: jobId,
      kind: 'code_index_repo',
      payload: deepClone(payload),
      status: 'scanning',
      phase: '',
      progress: null,
      stats: null,
      meta: null,
      error: '',
      result: null,
      created_at: Date.now(),
      updated_at: Date.now(),
      history: [{ at: Date.now(), status: 'scanning' }]
    });

    showIngestNotice(`코드 인덱싱을 시작했습니다. job=${jobId}`, 'warning');
    setInfo('ingestResult', { job_id: jobId, repoRoot: payload.repoRoot, fullReindex: Boolean(payload.fullReindex) });
    renderDocIngestFeedback();
    if (state.knowledgeModalOpen) renderKnowledgeModal();

    const finalJob = await waitForTrackedJob(jobId);
    await Promise.all([refreshKbStats(), refreshJobs()]);

    if (String(finalJob?.status || '') === 'completed') {
      const files = Number(finalJob?.result?.files || 0);
      const chunks = Number(finalJob?.result?.chunks || 0);
      showIngestNotice(
        `코드 인덱싱이 완료되었습니다. ${summarizeCodeIndexTarget(finalJob)} · ${formatNumber(files)} files · ${formatNumber(chunks)} chunks`,
        'good'
      );
      setInfo('ingestResult', finalJob.result || finalJob);
      if (options.closeKnowledgeModal) {
        state.knowledgeModalOpen = false;
        renderKnowledgeModal();
      }
      return finalJob;
    }

    if (String(finalJob?.status || '') === 'canceled') {
      showIngestNotice('코드 인덱싱 작업이 취소되었습니다.', 'warning');
      setInfo('ingestResult', finalJob);
      return finalJob;
    }

    const message = String(finalJob?.error || 'code_index_failed');
    showIngestNotice(`오류: ${message}`, 'danger');
    setInfo('ingestResult', finalJob);
    return finalJob;
  } catch (err) {
    showIngestNotice(`오류: ${err.message}`, 'danger');
    setInfo('ingestResult', `오류: ${err.message}`);
    return null;
  } finally {
    if (jobId && String(state.activeCodeIndexJobId || '') === jobId) {
      state.activeCodeIndexJobId = '';
    }
    renderDocIngestFeedback();
    if (state.knowledgeModalOpen) {
      renderKnowledgeModal();
    }
  }
}

async function startKnowledgeAnalysis(scope, sourceUris = []) {
  try {
    const payload = {
      kbId: 'default',
      scope,
      sourceUris,
      goal: String(state.analysisGoal || '').trim(),
      writebackMode: String(currentConfig()?.rag?.agenticAnalysisWritebackMode || 'both')
    };
    const out = await window.appApi.startKnowledgeAnalysisJob(payload);
    state.activeAnalysisJobId = String(out?.job_id || '').trim();
    setInfo('ingestResult', out);
    showIngestNotice(
      state.activeAnalysisJobId
        ? `지식 정리 작업을 시작했습니다. job=${state.activeAnalysisJobId}`
        : '지식 정리 작업을 시작했습니다.',
      'good'
    );
    await Promise.all([refreshJobs(), refreshAnalysisCatalog()]);
    renderKnowledgeSummary();
    renderKnowledgeWorkbench();
  } catch (err) {
    showIngestNotice(`오류: ${err.message}`, 'danger');
    setInfo('ingestResult', `오류: ${err.message}`);
  }
}

async function startBulkQuery() {
  try {
    const query = String(state.bulkQueryText || '').trim();
    const sourceUris = [...selectedBulkQuerySourceSet()];
    if (!query) {
      showBulkQueryNotice('bulk query 질의를 입력하세요.', 'warning');
      return;
    }
    if (currentBulkQueryScopeUsesSelection() && sourceUris.length === 0) {
      showBulkQueryNotice('bulk query 대상 문서를 하나 이상 선택하세요.', 'warning');
      return;
    }
    const payload = {
      kbId: 'default',
      query,
      scope: String(state.bulkQueryScope || 'selected_sources'),
      sourceUris,
      outputFormat: String(state.bulkQueryOutputFormat || 'markdown_table'),
      scanUnit: String(state.bulkQueryScanUnit || 'auto'),
      saveMode: String(state.bulkQuerySaveMode || 'preview_only')
    };
    const out = await window.appApi.startBulkQueryJob(payload);
    state.activeBulkQueryJobId = String(out?.job_id || '').trim();
    state.selectedBulkQueryRunId = state.activeBulkQueryJobId;
    state.activeBulkQueryResult = null;
    state.activeBulkQueryTrace = [];
    showBulkQueryNotice(
      state.activeBulkQueryJobId
        ? `대량 조회 작업을 시작했습니다. job=${state.activeBulkQueryJobId}`
        : '대량 조회 작업을 시작했습니다.',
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
      `bulk query 결과를 저장했습니다. ${String(out?.title || out?.source_uri || '').trim() || jobId}`,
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
      showBulkQueryNotice('복사할 결과가 없습니다.', 'warning');
      return;
    }
    await copyTextToClipboard(text);
    showBulkQueryNotice(`${mode === 'json' ? 'JSON' : 'Markdown'} 결과를 클립보드에 복사했습니다.`, 'good');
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

async function cancelSelectedJob(jobId) {
  if (!jobId) return;
  try {
    await window.appApi.cancelJob({ jobId });
    await refreshJobs();
  } catch (err) {
    setInfo('jobsRaw', `오류: ${err.message}`);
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
      renderWorkspaceConversation({ forceScrollToBottom: true });
      showBulkQueryNotice('새 Bulk Query 실행을 준비했습니다.', 'neutral');
      return;
    }
    state.threadId = `thread-${Date.now()}`;
    state.messages = [];
    state.chatDraft = '';
    clearPendingStream();
    renderWorkspaceSidebar();
    renderWorkspaceConversation({ forceScrollToBottom: true });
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
    state.threadId = button.dataset.threadId;
    const current = state.threads.find((row) => row.threadId === state.threadId);
    state.messages = current ? current.messages : [];
    clearPendingStream();
    renderWorkspaceSidebar();
    renderWorkspaceConversation({ forceScrollToBottom: true });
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
    syncChatControls();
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
  document.getElementById('sessionCodeTopK').addEventListener('change', (event) => {
    state.codeTopK = normalizeSessionTuningValue(event.target.value, state.codeTopK);
    syncChatControls();
  });
  document.getElementById('sessionCodeTopK').addEventListener('input', (event) => {
    state.codeTopK = normalizeSessionTuningValue(event.target.value, state.codeTopK);
    renderWorkspaceTuningUi();
    renderStatusSummary();
  });
  document.getElementById('sessionCodeTopKRange').addEventListener('input', (event) => {
    state.codeTopK = normalizeSessionTuningValue(event.target.value, state.codeTopK);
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
      if (nextMode !== 'bulk') {
        state.workspaceControlsExpanded = false;
      }
      state.workspaceMode = nextMode;
      syncWorkspaceSidebarMode();
      renderWorkspaceSidebar();
      renderWorkspaceConversation({ forceScrollToBottom: true });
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
  document.getElementById('clearChatPromptBtn').addEventListener('click', () => {
    const promptEl = workspacePromptElement();
    if (!promptEl) return;
    setActiveWorkspacePromptValue('');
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
  window.addEventListener('resize', () => {
    renderWorkspaceModeUi();
    resizeWorkspacePrompt();
  });
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.addEventListener('click', () => applySessionPreset(button.dataset.sessionPreset));
  });

  const knowledgeView = document.getElementById('view-knowledge');
  knowledgeView.addEventListener('input', (event) => {
    if (event.target.id === 'knowledgeDocSearch') {
      state.knowledgeDocSearch = event.target.value || '';
      renderKnowledgeWorkbench();
      return;
    }
    if (event.target.id === 'knowledgeCodeSearch') {
      state.knowledgeCodeSearch = event.target.value || '';
      renderKnowledgeWorkbench();
    }
  });

  knowledgeView.addEventListener('keydown', (event) => {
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
    const openModalButton = event.target.closest('[data-knowledge-open-modal]');
    if (openModalButton) {
      state.knowledgeModalKind = openModalButton.dataset.knowledgeOpenModal || state.knowledgeTab || 'docs';
      state.knowledgeModalOpen = true;
      if (state.knowledgeModalKind === 'docs') {
        state.docComposerMode = state.docComposerMode || 'text';
      } else {
        state.codeComposerMode = state.codeComposerMode || 'manual';
      }
      renderKnowledgeModal();
      return;
    }

    const closeModalButton = event.target.closest('[data-knowledge-close-modal]');
    if (closeModalButton) {
      const closeReason = closeModalButton.dataset.knowledgeCloseModal || '';
      if (!(closeReason === 'backdrop' && event.target !== closeModalButton)) {
        state.knowledgeModalOpen = false;
        renderKnowledgeModal();
        return;
      }
    }

    const tabButton = event.target.closest('[data-knowledge-tab]');
    if (tabButton) {
      state.knowledgeTab = tabButton.dataset.knowledgeTab || 'docs';
      setKnowledgeMobilePane('list');
      renderKnowledgeWorkbench();
      renderKnowledgeModal();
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

    const analysisRunButton = event.target.closest('[data-doc-analysis-run]');
    if (analysisRunButton) {
      const scope = analysisRunButton.dataset.docAnalysisRun || 'all';
      const selectedSourceUri = String(selectedDocSource()?.source_uri || '').trim();
      if (scope === 'selected' && !selectedSourceUri) {
        showIngestNotice('먼저 문서를 선택하세요.', 'warning');
        return;
      }
      startKnowledgeAnalysis(scope, scope === 'selected' ? [selectedSourceUri] : []);
      return;
    }

    const docComposeButton = event.target.closest('[data-doc-compose-mode]');
    if (docComposeButton) {
      state.docComposerMode = docComposeButton.dataset.docComposeMode || 'text';
      renderKnowledgeModal();
      return;
    }

    const codeComposeButton = event.target.closest('[data-code-compose-mode]');
    if (codeComposeButton) {
      state.codeComposerMode = codeComposeButton.dataset.codeComposeMode || 'manual';
      renderKnowledgeModal();
      return;
    }

    const docSelectButton = event.target.closest('[data-doc-source-uri]');
    if (docSelectButton) {
      state.selectedDocSourceUri = docSelectButton.dataset.docSourceUri || '';
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const codeLibrarySelectButton = event.target.closest('[data-code-library-key]');
    if (codeLibrarySelectButton) {
      const key = String(codeLibrarySelectButton.dataset.codeLibraryKey || '');
      if (key.startsWith('repo:')) {
        state.selectedCodeKind = 'repo';
        state.selectedRepoRoot = key.slice(5) || '';
      } else {
        state.selectedCodeKind = 'manual';
        state.selectedManualCodeEntryId = key.startsWith('manual:') ? key.slice(7) : '';
      }
      if (isKnowledgeStackMode()) setKnowledgeMobilePane('detail');
      renderKnowledgeWorkbench();
      return;
    }

    const docCreateButton = event.target.closest('[data-doc-create]');
    if (docCreateButton) {
      const mode = docCreateButton.dataset.docCreate;
      if (activeDocIngestJob()) {
        showIngestNotice('이미 문서 추가 작업이 진행 중입니다.', 'warning');
        return;
      }
      if (mode === 'text') {
        const title = document.getElementById('docCreateTitle')?.value?.trim() || 'manual-doc';
        const text = document.getElementById('docCreateText')?.value || '';
        const tags = parseTags(document.getElementById('docCreateTags')?.value || '');
        void startDocIngestJobFlow('text', {
          kbId: 'default',
          sourceUri: `paste://${Date.now()}`,
          title,
          text,
          tags
        }, { closeKnowledgeModal: true });
        return;
      }
      if (mode === 'file') {
        const filePath = document.getElementById('docCreateFilePath')?.value?.trim() || '';
        const title = document.getElementById('docCreateFileTitle')?.value?.trim() || '';
        const tags = parseTags(document.getElementById('docCreateFileTags')?.value || '');
        void startDocIngestJobFlow('file', { kbId: 'default', filePath, title, tags }, { closeKnowledgeModal: true });
        return;
      }
      const url = document.getElementById('docCreateUrl')?.value?.trim() || '';
      const title = document.getElementById('docCreateUrlTitle')?.value?.trim() || '';
      const tags = parseTags(document.getElementById('docCreateUrlTags')?.value || '');
      void startDocIngestJobFlow('url', { kbId: 'default', url, title, tags }, { closeKnowledgeModal: true });
      return;
    }

    const docSaveButton = event.target.closest('[data-doc-save]');
    if (docSaveButton) {
      const sourceUri = docSaveButton.dataset.docSave || '';
      runIngestAction(async () => {
        const selected = selectedDocSource();
        return window.appApi.updateDocSource({
          kbId: 'default',
          sourceUri,
          title: document.getElementById('docDetailTitle')?.value?.trim() || selected?.title || '',
          tags: parseTags(document.getElementById('docDetailTags')?.value || ''),
          text: document.getElementById('docDetailContent')?.value || ''
        });
      });
      return;
    }

    const docRefreshButton = event.target.closest('[data-doc-refresh]');
    if (docRefreshButton) {
      const selected = selectedDocSource();
      if (!selected) {
        showIngestNotice('먼저 문서를 선택하세요.', 'warning');
        return;
      }
      if (activeDocIngestJob()) {
        showIngestNotice('이미 문서 작업이 진행 중입니다.', 'warning');
        return;
      }
      const title = document.getElementById('docDetailTitle')?.value?.trim() || selected.title || '';
      const tags = parseTags(document.getElementById('docDetailTags')?.value || '');
      if (String(selected.source_type || '') === 'file') {
        void startDocIngestJobFlow('file', { kbId: 'default', filePath: selected.source_uri, title, tags });
        return;
      }
      void startDocIngestJobFlow('url', { kbId: 'default', url: selected.source_uri, title, tags });
      return;
    }

    const docReindexButton = event.target.closest('[data-doc-reindex]');
    if (docReindexButton) {
      const selected = selectedDocSource();
      if (!selected) {
        showIngestNotice('먼저 문서를 선택하세요.', 'warning');
        return;
      }
      if (activeDocIngestJob()) {
        showIngestNotice('이미 문서 작업이 진행 중입니다.', 'warning');
        return;
      }
      const title = document.getElementById('docDetailTitle')?.value?.trim() || selected.title || '';
      const tags = parseTags(document.getElementById('docDetailTags')?.value || '');
      if (String(selected.source_type || '') === 'paste') {
        void startDocIngestJobFlow('text', {
          kbId: 'default',
          sourceUri: selected.source_uri,
          title,
          text: document.getElementById('docDetailContent')?.value || '',
          tags
        });
        return;
      }
      if (String(selected.source_type || '') === 'file') {
        void startDocIngestJobFlow('file', { kbId: 'default', filePath: selected.source_uri, title, tags });
        return;
      }
      void startDocIngestJobFlow('url', { kbId: 'default', url: selected.source_uri, title, tags });
      return;
    }

    const docDeleteButton = event.target.closest('[data-doc-delete]');
    if (docDeleteButton) {
      const sourceUri = docDeleteButton.dataset.docDelete || '';
      if (!window.confirm(`이 문서를 삭제할까요?\n${sourceUri}`)) return;
      runIngestAction(async () => {
        const out = await window.appApi.deleteDocSource({ kbId: 'default', sourceUri });
        if (state.selectedDocSourceUri === sourceUri) {
          state.selectedDocSourceUri = '';
        }
        return out;
      });
      return;
    }

    const codeCreateButton = event.target.closest('[data-code-create]');
    if (codeCreateButton) {
      const mode = codeCreateButton.dataset.codeCreate;
      if (mode === 'manual') {
        runIngestAction(async () => {
          const snippet = document.getElementById('codeCreateSnippet')?.value || '';
          return window.appApi.saveManualCodeEntry({
            codeKbId: 'default',
            path: document.getElementById('codeCreatePath')?.value?.trim() || 'src/example.js',
            startLine: 1,
            endLine: Math.max(1, snippet.split('\n').length),
            language: document.getElementById('codeCreateLanguage')?.value?.trim() || 'text',
            symbols: serializeDelimitedValues(document.getElementById('codeCreateSymbols')?.value || '', 48),
            snippet
          });
        }, { closeKnowledgeModal: true });
        return;
      }
      if (activeCodeIndexJob()) {
        showIngestNotice('이미 코드 인덱싱 작업이 진행 중입니다.', 'warning');
        return;
      }
      const repoRoot = document.getElementById('repoCreateRoot')?.value?.trim() || '.';
      void startCodeIndexJobFlow(
        { codeKbId: 'default', repoRoot, fullReindex: mode === 'repo-full' },
        { closeKnowledgeModal: true }
      );
      return;
    }

    const codeSaveButton = event.target.closest('[data-code-save]');
    if (codeSaveButton) {
      const entryId = codeSaveButton.dataset.codeSave || '';
      runIngestAction(async () => {
        const snippet = document.getElementById('codeDetailSnippet')?.value || '';
        return window.appApi.saveManualCodeEntry({
          codeKbId: 'default',
          entryId,
          path: document.getElementById('codeDetailPath')?.value?.trim() || 'src/example.js',
          startLine: 1,
          endLine: Math.max(1, snippet.split('\n').length),
          language: document.getElementById('codeDetailLanguage')?.value?.trim() || 'text',
          symbols: serializeDelimitedValues(document.getElementById('codeDetailSymbols')?.value || '', 48),
          snippet
        });
      });
      return;
    }

    const codeDeleteButton = event.target.closest('[data-code-delete]');
    if (codeDeleteButton) {
      const entryId = codeDeleteButton.dataset.codeDelete || '';
      if (!window.confirm('이 수동 코드 항목을 삭제할까요?')) return;
      runIngestAction(async () => {
        const out = await window.appApi.deleteManualCodeEntry({ codeKbId: 'default', entryId });
        if (state.selectedManualCodeEntryId === entryId) {
          state.selectedManualCodeEntryId = '';
        }
        return out;
      });
      return;
    }

    const codeReindexButton = event.target.closest('[data-code-reindex]');
    if (codeReindexButton) {
      const entryId = codeReindexButton.dataset.codeReindex || '';
      runIngestAction(async () => {
        const snippet = document.getElementById('codeDetailSnippet')?.value || '';
        return window.appApi.saveManualCodeEntry({
          codeKbId: 'default',
          entryId,
          path: document.getElementById('codeDetailPath')?.value?.trim() || 'src/example.js',
          startLine: 1,
          endLine: Math.max(1, snippet.split('\n').length),
          language: document.getElementById('codeDetailLanguage')?.value?.trim() || 'text',
          symbols: serializeDelimitedValues(document.getElementById('codeDetailSymbols')?.value || '', 48),
          snippet
        });
      });
      return;
    }

    const repoQuickButton = event.target.closest('[data-repo-reindex-quick]');
    if (repoQuickButton) {
      const repoRoot = repoQuickButton.dataset.repoReindexQuick || '';
      if (activeCodeIndexJob()) {
        showIngestNotice('이미 코드 인덱싱 작업이 진행 중입니다.', 'warning');
        return;
      }
      void startCodeIndexJobFlow({ codeKbId: 'default', repoRoot, fullReindex: false });
      return;
    }

    const repoFullButton = event.target.closest('[data-repo-reindex-full]');
    if (repoFullButton) {
      const repoRoot = repoFullButton.dataset.repoReindexFull || '';
      if (activeCodeIndexJob()) {
        showIngestNotice('이미 코드 인덱싱 작업이 진행 중입니다.', 'warning');
        return;
      }
      void startCodeIndexJobFlow({ codeKbId: 'default', repoRoot, fullReindex: true });
      return;
    }

    const repoDeleteButton = event.target.closest('[data-repo-delete]');
    if (repoDeleteButton) {
      const repoRoot = repoDeleteButton.dataset.repoDelete || '';
      if (!window.confirm(`이 레포 인덱스를 제거할까요?\n${repoRoot}`)) return;
      runIngestAction(async () => {
        const out = await window.appApi.removeIndexedRepo({ codeKbId: 'default', repoRoot });
        if (state.selectedRepoRoot === repoRoot) {
          state.selectedRepoRoot = '';
        }
        return out;
      });
    }
  });

  const workspaceView = document.getElementById('view-workspace');
  workspaceView.addEventListener('input', (event) => {
    if (event.target.id === 'bulkQuerySourceSearch') {
      const cursor = Number(event.target.selectionStart || 0);
      state.bulkQuerySourceSearch = event.target.value || '';
      renderBulkQueryPickerModal();
      const input = document.getElementById('bulkQuerySourceSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(cursor, cursor);
      }
    }
  });

  workspaceView.addEventListener('change', (event) => {
    if (event.target.id === 'bulkQueryOutputFormat') {
      state.bulkQueryOutputFormat = event.target.value || 'markdown_table';
      renderBulkQuerySummary();
      renderWorkspaceConversation();
      return;
    }
    if (event.target.id === 'bulkQueryScanUnit') {
      state.bulkQueryScanUnit = event.target.value || 'auto';
      renderBulkQuerySummary();
      renderWorkspaceConversation();
      return;
    }
    if (event.target.id === 'bulkQueryScope') {
      state.bulkQueryScope = event.target.value || 'selected_sources';
      renderBulkQuerySummary();
      renderBulkQuerySelectionPanel();
      renderWorkspaceConversation();
      return;
    }
    if (event.target.id === 'bulkQuerySaveMode') {
      state.bulkQuerySaveMode = event.target.value || 'preview_only';
      renderBulkQuerySummary();
      renderWorkspaceConversation();
      return;
    }
    if (event.target.id === 'bulkQuerySourceTypeFilter') {
      state.bulkQuerySourceTypeFilter = event.target.value || 'all';
      renderBulkQueryPickerModal();
      return;
    }
    if (event.target.id === 'bulkQueryTagFilter') {
      state.bulkQueryTagFilter = event.target.value || 'all';
      renderBulkQueryPickerModal();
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
      renderBulkQueryPickerModal();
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
      state.bulkQuerySelectedSources = filteredBulkQueryDocSources()
        .map((row) => String(row?.source_uri || '').trim())
        .filter(Boolean);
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
        showBulkQueryNotice('저장할 실행 결과를 먼저 선택하세요.', 'warning');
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
    renderKnowledgeModal();
  });

  document.getElementById('refreshJobs').addEventListener('click', refreshJobs);
  document.getElementById('jobFilter').addEventListener('change', (event) => {
    state.jobFilter = event.target.value || 'all';
    renderJobs();
  });
  document.getElementById('cancelJob').addEventListener('click', () => cancelSelectedJob(document.getElementById('cancelJobId').value.trim()));
  document.getElementById('jobsList').addEventListener('click', (event) => {
    const button = event.target.closest('[data-job-cancel]');
    if (!button) return;
    cancelSelectedJob(button.dataset.jobCancel);
  });

  document.getElementById('refreshStatus').addEventListener('click', refreshStatus);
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
  document.getElementById('adminShowAdvanced').addEventListener('change', (event) => {
    state.adminShowAdvanced = Boolean(event.target.checked);
    renderAdminUi();
  });
  document.getElementById('toggleUpstreamTokenVisibility').addEventListener('click', () => {
    state.adminTokenVisible = !state.adminTokenVisible;
    renderAdminUi();
  });
  document.getElementById('adminModelSelect').addEventListener('change', () => {
    renderAdminModelCatalog();
  });
  [
    ['adminDocTopKDefault', 'adminDocTopKDefaultRange'],
    ['adminCodeTopKDefault', 'adminCodeTopKDefaultRange'],
    ['adminContextMaxCharsTotal', 'adminContextMaxCharsTotalRange'],
    ['adminContextDocsMaxChars', 'adminContextDocsMaxCharsRange'],
    ['adminContextCodeMaxChars', 'adminContextCodeMaxCharsRange']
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
    'adminCodeTopKDefault',
    'adminUpstreamTimeoutMs',
    'adminContextMaxCharsTotal',
    'adminContextDocsMaxChars',
    'adminContextCodeMaxChars',
    'adminAgenticAnalysisEnabled',
    'adminAgenticAnalysisMode',
    'adminDocStoreMode',
    'adminUrlMaxBytes',
    'adminLogLevel',
    'adminLogRotateMaxBytes'
  ].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderAdminOverview);
    document.getElementById(id).addEventListener('change', renderAdminOverview);
  });
  ['adminUrlMaxBytes', 'adminLogRotateMaxBytes'].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderAdminUi);
    document.getElementById(id).addEventListener('change', renderAdminUi);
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

async function bootstrap() {
  if (typeof window.appApi.onChatStream === 'function') {
    window.appApi.onChatStream(handleChatStream);
  }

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
