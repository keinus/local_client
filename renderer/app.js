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
const SESSION_PRESET_LABELS = Object.freeze({
  balanced: 'Balanced',
  docs: 'Docs',
  code: 'Code',
  fast: 'Fast'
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
  lastChatRaw: '',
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
  threadQuery: '',
  jobFilter: 'all',
  knowledgeTab: 'docs',
  knowledgeDocSearch: '',
  knowledgeCodeSearch: '',
  analysisGoal: '',
  analysisResults: [],
  activeAnalysisJobId: '',
  activeAnalysisResult: null,
  lastAppliedAnalysisJobId: '',
  docComposerMode: 'text',
  codeComposerMode: 'manual',
  selectedDocSourceUri: '',
  selectedManualCodeEntryId: '',
  selectedRepoRoot: '',
  selectedCodeKind: 'manual',
  knowledgeModalOpen: false,
  knowledgeModalKind: 'docs'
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

function showAdminNotice(text, tone = 'neutral') {
  setNotice('adminNotice', text, tone);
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
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || 'Custom';
  const docTotal = totalKbChunks(state.kbStats?.doc);
  const codeTotal = totalKbChunks(state.kbStats?.code);
  const retrievalLabel = state.ragEnabled ? `${formatNumber(state.docTopK)} doc / ${formatNumber(state.codeTopK)} code` : '대화 전용';
  const knowledgeLabel = `${formatNumber(docTotal + codeTotal)} chunks`;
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
        <span class="chat-empty-chip">Preset · ${esc(presetLabel)}</span>
        <span class="chat-empty-chip">Model · ${esc(modelLabel)}</span>
        <span class="chat-empty-chip">Context · ${esc(retrievalLabel)}</span>
        <span class="chat-empty-chip">Knowledge · ${esc(knowledgeLabel)}</span>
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
      const promptEl = document.getElementById('chatPrompt');
      if (!promptEl || state.sending) return;
      promptEl.value = button.dataset.promptSuggestion || '';
      promptEl.focus();
      promptEl.setSelectionRange(promptEl.value.length, promptEl.value.length);
    });
  });
}

function renderStatusSummary() {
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
  const presetLabel = SESSION_PRESET_LABELS[presetKey] || 'Custom';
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
  const statusPills = [
    workspaceStatusPillHtml('현재 상태', chatStatus, chatTone),
    workspaceStatusPillHtml('모델', modelLabel, ''),
    workspaceStatusPillHtml('Preset', presetLabel, ''),
    workspaceStatusPillHtml('RAG', state.ragEnabled ? 'On' : 'Off', state.ragEnabled ? 'good' : 'muted'),
    workspaceStatusPillHtml('Stream', state.stream ? 'On' : 'Off', state.stream ? 'good' : 'muted')
  ].join('');
  const signalCards = [
    workspaceSignalCardHtml('Provider', upstreamReady ? 'Connected' : 'Setup', providerHost, upstreamReady ? 'good' : 'warning'),
    workspaceSignalCardHtml('Knowledge', formatNumber(docTotal + codeTotal), `${formatNumber(docTotal)} doc / ${formatNumber(codeTotal)} code`, ''),
    workspaceSignalCardHtml('Thread', currentThreadTitle(), `${formatNumber(messageCount)}개 메시지`, ''),
    workspaceSignalCardHtml('Jobs', formatNumber(activeJobs), activeJobs ? '백그라운드 작업 진행 중' : '활성 작업 없음', activeJobs ? 'warning' : 'good')
  ].join('');

  const sessionGlance = document.getElementById('workspaceSessionGlance');
  if (sessionGlance) {
    sessionGlance.innerHTML = [
      workspaceStatusPillHtml('Preset', presetLabel, ''),
      workspaceStatusPillHtml('RAG', state.ragEnabled ? '검색 컨텍스트 포함' : '대화 전용', state.ragEnabled ? 'good' : 'muted'),
      workspaceStatusPillHtml('Reply', state.stream ? 'Streaming' : 'Single response', state.stream ? 'good' : '')
    ].join('');
  }

  const conversationThreadLabel = document.getElementById('conversationThreadLabel');
  if (conversationThreadLabel) {
    conversationThreadLabel.textContent = `${currentThreadTitle()} · ${formatNumber(messageCount)}개 메시지`;
  }

  const conversationStatusStrip = document.getElementById('conversationStatusStrip');
  if (conversationStatusStrip) {
    conversationStatusStrip.innerHTML = [
      workspaceStatusPillHtml('Activity', chatStatus, chatTone),
      workspaceStatusPillHtml('Model', modelLabel, ''),
      workspaceStatusPillHtml('Context', state.ragEnabled ? `${state.docTopK}/${state.codeTopK}` : 'Off', state.ragEnabled ? 'good' : 'muted')
    ].join('');
  }

  const workspaceStatus = document.getElementById('workspaceStatusSummary');
  if (workspaceStatus) {
    workspaceStatus.innerHTML = `
      <div class="workspace-status-current ${chatTone}">
        <div class="workspace-status-copy">
          <span class="workspace-status-kicker">ACTIVITY</span>
          <strong class="workspace-status-title">${esc(chatStatus)}</strong>
          <p class="workspace-status-detail">${esc(chatStatusDetail())}</p>
        </div>
        <span class="pill ${chatTone}">${esc(upstreamReady ? 'runtime ready' : 'runtime setup')}</span>
      </div>
      <div class="workspace-status-pill-row">
        ${statusPills}
      </div>
      <div class="workspace-signal-grid">
        ${signalCards}
      </div>
      <details class="details-block workspace-status-details">
        <summary>Raw runtime status</summary>
        <pre class="compact-pre workspace-raw-pre">${esc(text)}</pre>
      </details>
    `;
  }

  const workspaceStatusPill = document.getElementById('workspaceStatusCollapsedPill');
  if (workspaceStatusPill) {
    workspaceStatusPill.textContent = chatStatus;
    workspaceStatusPill.className = `pill ${chatTone === 'neutral' ? 'subtle' : chatTone}`;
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
  const promptEl = document.getElementById('chatPrompt');
  const sendBtn = document.getElementById('sendChatBtn');
  const clearBtn = document.getElementById('clearChatPromptBtn');

  if (promptEl) {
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
  return String(value || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 32);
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

function escAttr(value) {
  return esc(value).replaceAll('`', '&#96;');
}

function docSourceTypeLabel(type) {
  if (type === 'paste') return 'Text';
  if (type === 'file') return 'File';
  if (type === 'url') return 'URL';
  return type || 'Doc';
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

function summarizeJobStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const order = [
    ['source_count', 'sources'],
    ['read_groups', 'read'],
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
  state.view = Object.prototype.hasOwnProperty.call(VIEW_META, view) ? view : 'workspace';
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
  metaGrid.innerHTML = [
    metricCardHtml('Model ID', selected?.id || '-', selected?.description || '선택된 모델 식별자', ''),
    metricCardHtml('Context', formatModelMetaValue(selected?.contextWindow, ' tokens'), '입력 컨텍스트 한도', ''),
    metricCardHtml('Max Output', formatModelMetaValue(selected?.maxOutputTokens, ' tokens'), '출력 토큰 한도', ''),
    metricCardHtml('Size', selected?.parameterSize || '-', '모델 크기 또는 파라미터 표시', ''),
    metricCardHtml('Family', family || '-', selected?.format || '모델 계열', ''),
    metricCardHtml('Provider', selected?.ownedBy || '-', selected?.quantization || '메타데이터 기준 제공자', '')
  ].join('');

  if (state.adminModelOptionsLoading) {
    setNotice('adminModelCatalogNotice', '백엔드에서 모델 카탈로그를 불러오는 중입니다.', 'neutral');
  } else if (state.adminModelOptionsError) {
    setNotice('adminModelCatalogNotice', `모델 카탈로그 조회 실패: ${state.adminModelOptionsError}`, 'warning');
  } else if (state.adminModelOptionsSourceUrl) {
    setNotice('adminModelCatalogNotice', `${options.length}개 모델 동기화 완료 · ${state.adminModelOptionsSourceUrl}`, 'good');
  } else {
    setNotice('adminModelCatalogNotice', '저장된 기본 모델 정보만 사용 중입니다.', 'neutral');
  }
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

  grid.innerHTML = [
    metricCardHtml('상태', exists ? '저장됨' : '미저장', `profile ${state.tokenMeta.profileId || 'default'}`, exists ? 'good' : 'warning'),
    metricCardHtml('파일', state.tokenMeta.tokenFile || '-', state.tokenMeta.tokenPath || '-', ''),
    metricCardHtml(
      '마지막 저장',
      state.tokenMeta.modifiedAt ? formatTime(state.tokenMeta.modifiedAt) : '-',
      state.tokenMeta.sizeBytes ? `${formatNumber(state.tokenMeta.sizeBytes)} bytes` : '암호화 시크릿 파일 기준',
      ''
    )
  ].join('');
  renderAdminOverview();
}

function updateStatusBadge() {
  const badge = document.getElementById('statusBadge');
  if (!badge) return;

  if (!state.status) {
    badge.textContent = '상태 확인 중...';
    return;
  }

  const host = `${state.status.providerHost}:${state.status.providerPort}`;
  const upstream = state.status.upstream || {};
  const secretText = upstream.appliedTokenConfigured
    ? '토큰 적용됨'
    : upstream.storedTokenExists
      ? '토큰 저장됨'
      : '토큰 없음';
  const restartText = state.status.pendingRestart ? ' · 재시작 필요' : '';
  badge.textContent = `${host} · ${secretText}${restartText}`;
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

function renderOperationsHeroStats() {
  const el = document.getElementById('operationsHeroStats');
  if (!el) return;

  const failed = state.jobs.filter((job) => String(job.status || '') === 'failed').length;
  el.innerHTML = [
    compactMetricHtml('작업 필터', state.jobFilter || 'all', 'active / failed / completed 기준으로 보기 변경', ''),
    compactMetricHtml('히스토리', state.historyMeta?.mode || state.status?.historyStoreMode || '-', '현재 저장 방식', ''),
    compactMetricHtml('문제 작업', formatNumber(failed), failed ? '실패 작업을 먼저 확인하세요.' : '눈에 띄는 실패 없음', failed ? 'warning' : 'good')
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
            <p class="eyebrow">SESSION</p>
            <h2>런타임 조정</h2>
          </div>
          <label class="field compact-field workspace-session-model-field model-select-field">
            <span>모델</span>
            <div class="workspace-session-model-inline">
              <select id="workspaceModelSelect"></select>
              <button type="button" class="secondary slim-btn" id="refreshModelListBtn">모델 새로고침</button>
            </div>
          </label>
          <span id="workspaceModelNotice" class="notice neutral workspace-session-notice">모델 목록을 준비 중입니다.</span>
        </div>
        <div class="workspace-runtime-compact-grid">
          <section class="workspace-runtime-card workspace-runtime-preset-block">
            <span class="workspace-runtime-label">Preset</span>
            <div class="preset-row workspace-runtime-presets">
            ${Object.keys(SESSION_PRESETS)
              .map(
                (key) =>
                  `<button type="button" class="session-preset" data-session-preset="${escAttr(key)}">${esc(SESSION_PRESET_LABELS[key] || key)}</button>`
              )
              .join('')}
            </div>
          </section>
          <section class="workspace-runtime-card workspace-runtime-controls-block">
            <span class="workspace-runtime-label">Retrieval</span>
            <div class="workspace-runtime-inline-controls">
              <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                <span>RAG</span>
                <input id="sessionRagEnabled" type="checkbox" />
              </label>
              <label class="field checkbox-field compact-field workspace-runtime-toggle-field">
                <span>Stream</span>
                <input id="sessionStream" type="checkbox" />
              </label>
              <label class="field compact-field workspace-runtime-inline-field">
                <span>문서 Top-K</span>
                <input id="sessionDocTopK" type="number" min="1" max="50" />
              </label>
              <label class="field compact-field workspace-runtime-inline-field">
                <span>코드 Top-K</span>
                <input id="sessionCodeTopK" type="number" min="1" max="50" />
              </label>
            </div>
          </section>
        </div>
      </section>

      <section class="panel conversation-panel chat-stage-panel">
        <div class="conversation-stage-head">
          <div>
            <p class="eyebrow">CHAT</p>
            <h2>대화 작업면</h2>
            <p id="conversationThreadLabel" class="conversation-thread-label">기본 대화 · 0개 메시지</p>
          </div>
          <div id="conversationStatusStrip" class="conversation-status-strip"></div>
        </div>
        <div class="chat-scroll-wrap">
          <div id="chatMessages" class="messages chat-messages"></div>
        </div>

        <div class="composer-shell">
          <label class="composer-field">
            <span class="composer-label">PROMPT</span>
            <textarea id="chatPrompt" rows="4" placeholder="메시지를 입력하세요. Enter 전송, Shift+Enter 줄바꿈"></textarea>
          </label>
          <div class="composer-footer">
            <div class="composer-meta">
              <span id="chatSystemMessage" class="notice neutral">준비됨</span>
            </div>
            <div class="toolbar">
              <button type="button" class="secondary slim-btn" id="clearChatPromptBtn">비우기</button>
              <button type="button" id="sendChatBtn">보내기</button>
            </div>
          </div>
        </div>
      </section>

      <section id="workspaceStatusPanel" class="panel workspace-status-panel collapsed">
        <div class="panel-head compact workspace-status-head">
          <div>
            <p class="eyebrow">STATUS</p>
            <h2>운영 요약</h2>
          </div>
          <div class="workspace-status-head-actions">
            <span id="workspaceStatusCollapsedPill" class="pill subtle">대기 중</span>
            <button type="button" class="secondary slim-btn" id="toggleWorkspaceStatusBtn" aria-expanded="false">펼치기</button>
          </div>
        </div>
        <div id="workspaceStatusBody" class="workspace-status-body" hidden>
          <div id="workspaceStatusSummary" class="workspace-status-summary"></div>
        </div>
      </section>
    </div>
  `;
  syncWorkspaceStatusPanel();

  knowledge.innerHTML = `
    <section class="panel page-intro">
      <div class="page-intro-copy">
        <p class="eyebrow">KNOWLEDGE</p>
        <h2>지식베이스 관리</h2>
        <p>문서와 코드 자산을 추가하고, 필요한 항목을 선택해 수정하거나 재인덱싱합니다.</p>
      </div>
      <div id="knowledgeSummary" class="summary-grid compact-summary"></div>
    </section>

    <section class="panel knowledge-shell-panel">
      <div class="knowledge-shell-header">
        <div class="panel-head knowledge-shell-head">
          <div>
            <p class="eyebrow">LIBRARY</p>
            <h2>선택하고 관리하기</h2>
            <p class="panel-copy">왼쪽 목록에서 고르고, 오른쪽 작업 영역에서 수정하거나 삭제합니다.</p>
          </div>
          <div class="toolbar wrap knowledge-shell-actions">
            <button type="button" data-knowledge-open-modal="docs">문서 추가</button>
            <button type="button" class="secondary" data-knowledge-open-modal="code">코드 추가</button>
            <div class="segmented-control knowledge-tab-switch">
              <button type="button" class="secondary" data-knowledge-tab="docs">문서</button>
              <button type="button" class="secondary" data-knowledge-tab="code">코드</button>
            </div>
          </div>
        </div>
        <div id="knowledgeStageSummary" class="knowledge-stage-summary"></div>
      </div>
      <div class="knowledge-stage-body">
        <aside class="knowledge-sidebar">
          <div id="knowledgeSidebar"></div>
        </aside>
        <section class="knowledge-detail">
          <div class="knowledge-status-panel">
            <span id="ingestResultNotice" class="notice neutral">작업을 실행하면 결과가 여기에 표시됩니다.</span>
            <pre id="ingestResult" class="compact-pre knowledge-inline-result">대기 중...</pre>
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
    <section class="panel page-intro admin-intro-panel">
      <div class="page-intro-copy">
        <p class="eyebrow">ADMIN</p>
        <h2>운영 제어 센터</h2>
        <p>백엔드 연결, 기본 RAG 정책, 수집 정책을 한 화면에서 조정하되 자주 쓰는 값이 먼저 보이도록 정리했습니다.</p>
      </div>
      <div id="adminOverview" class="summary-grid compact-summary"></div>
    </section>

    <section class="panel admin-actions-panel">
      <div class="panel-head">
        <div>
          <p class="eyebrow">SETTINGS</p>
          <h2>설정</h2>
        </div>
        <div class="toolbar wrap">
          <button type="button" id="loadConfigBtn" class="secondary">다시 읽기</button>
          <button type="button" id="resetConfigDraftBtn" class="secondary">폼 되돌리기</button>
          <button type="button" id="saveConfigBtn">설정 저장</button>
        </div>
      </div>
      <span id="adminNotice" class="notice neutral">설정을 불러오는 중입니다.</span>
    </section>

    <div class="admin-grid admin-settings-grid">
      <section class="panel admin-wide-panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">BACKEND</p>
            <h2>백엔드 연결과 모델</h2>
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
            <span>API Timeout(ms)</span>
            <input id="adminUpstreamTimeoutMs" type="number" min="1" value="60000" />
          </label>
          <label class="field">
            <span>기본 모델</span>
            <select id="adminModelSelect"></select>
          </label>
        </div>
        <span id="adminModelCatalogNotice" class="notice neutral">모델 카탈로그를 준비 중입니다.</span>
        <div id="adminModelMetaGrid" class="summary-grid model-meta-grid"></div>

        <div class="section-divider"></div>

        <div class="panel-head compact">
          <div>
            <p class="eyebrow">SECRETS</p>
            <h2>토큰 저장</h2>
          </div>
          <div class="toolbar wrap">
            <button type="button" id="checkUpstreamToken" class="secondary">토큰 상태 확인</button>
            <button type="button" id="saveUpstreamToken">토큰 저장</button>
          </div>
        </div>
        <label class="field">
          <span>Bearer Token</span>
          <textarea id="upstreamToken" rows="5" placeholder="Bearer token 입력"></textarea>
        </label>
        <span id="tokenStoredNotice" class="notice neutral">토큰 저장 상태 확인 대기 중입니다.</span>
        <div id="tokenMetaGrid" class="summary-grid token-meta-grid"></div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">RAG</p>
            <h2>기본 정책</h2>
            <p class="panel-copy">자주 조정하는 기본 검색 깊이와 컨텍스트 예산을 먼저 배치하고, 세부 튜닝은 아래 확장 영역으로 분리했습니다.</p>
          </div>
        </div>
        <div class="admin-section-stack">
          <section class="admin-section-card">
            <div class="admin-section-head">
              <div>
                <p class="eyebrow">DEFAULTS</p>
                <h3>기본 검색값</h3>
              </div>
              <p class="panel-copy">대부분의 질문에 바로 영향을 주는 값입니다.</p>
            </div>
            <div class="field-grid two">
              <label class="field checkbox-field two-col">
                <span>기본 RAG 활성화</span>
                <input id="adminRagEnabledDefault" type="checkbox" />
              </label>
              <label class="field">
                <span>문서 Top-K 기본값</span>
                <input id="adminDocTopKDefault" type="number" min="1" value="8" />
              </label>
              <label class="field">
                <span>코드 Top-K 기본값</span>
                <input id="adminCodeTopKDefault" type="number" min="1" value="8" />
              </label>
              <label class="field">
                <span>총 컨텍스트 글자수</span>
                <input id="adminContextMaxCharsTotal" type="number" min="1" value="24000" />
              </label>
              <label class="field">
                <span>문서 컨텍스트 예산</span>
                <input id="adminContextDocsMaxChars" type="number" min="1" value="14000" />
              </label>
              <label class="field">
                <span>코드 컨텍스트 예산</span>
                <input id="adminContextCodeMaxChars" type="number" min="1" value="10000" />
              </label>
            </div>
          </section>

          <details class="details-block admin-advanced-details">
            <summary>고급 retrieval 튜닝</summary>
            <div class="admin-section-card admin-advanced-card">
              <div class="admin-section-head">
                <div>
                  <p class="eyebrow">ADVANCED</p>
                  <h3>Embedding, Rerank, Packing</h3>
                </div>
                <p class="panel-copy">튜닝이 필요한 경우에만 조정하는 확장 설정입니다.</p>
              </div>
              <div class="field-grid two">
                <label class="field">
                  <span>Embedding Provider</span>
                  <input id="adminEmbeddingProvider" type="text" value="openai_compatible" />
                </label>
                <label class="field">
                  <span>Embedding Model</span>
                  <input id="adminEmbeddingModel" type="text" value="text-embedding-3-small" />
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
            </div>
          </details>

          <details class="details-block admin-advanced-details">
            <summary>지식 정리 백그라운드 분석</summary>
            <div class="admin-section-card admin-advanced-card">
              <div class="admin-section-head">
                <div>
                  <p class="eyebrow">ANALYSIS</p>
                  <h3>Agentic Knowledge Analysis</h3>
                </div>
                <p class="panel-copy">백그라운드 정리 job의 계획, 읽기 병렬도, writeback 정책을 조정합니다.</p>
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
            </div>
          </details>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">INGEST</p>
            <h2>문서 수집 정책</h2>
            <p class="panel-copy">외부 문서를 가져올 때의 저장 엔진과 네트워크 제한을 정합니다.</p>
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
            <span>URL Max Bytes</span>
            <input id="adminUrlMaxBytes" type="number" min="1" value="20971520" />
          </label>
          <label class="field">
            <span>Redirect Limit</span>
            <input id="adminRedirectLimit" type="number" min="1" value="5" />
          </label>
          <label class="field">
            <span>Connect Timeout(ms)</span>
            <input id="adminConnectTimeoutMs" type="number" min="1" value="5000" />
          </label>
          <label class="field">
            <span>Read Timeout(ms)</span>
            <input id="adminReadTimeoutMs" type="number" min="1" value="30000" />
          </label>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <p class="eyebrow">LOGGING</p>
            <h2>로그 정책</h2>
            <p class="panel-copy">디버깅 시 필요한 수준만 남기고 기본은 운영 친화적으로 유지합니다.</p>
          </div>
        </div>
        <div class="field-grid two">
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
            <span>Rotate Max Bytes</span>
            <input id="adminLogRotateMaxBytes" type="number" min="1" value="20971520" />
          </label>
          <label class="field">
            <span>Rotate Max Files</span>
            <input id="adminLogRotateMaxFiles" type="number" min="1" value="5" />
          </label>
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
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
  renderKnowledgeModal();
  renderOperationsHeroStats();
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
            <span class="thread-item-count">${esc(`${count} msg`)}</span>
          </span>
          <span class="thread-item-preview">${esc(latestThreadPreview(row.messages))}</span>
          <span class="thread-item-time">${esc(formatTime(row.updatedAt))}</span>
        </button>
      `;
    })
    .join('');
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
      box.scrollTop = box.scrollHeight;
    }
  });
}

function renderKnowledgeSummary() {
  const el = document.getElementById('knowledgeSummary');
  if (!el) return;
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
  renderSidebarSummary();
}

function renderKnowledgeStageSummary(summary) {
  const el = document.getElementById('knowledgeStageSummary');
  if (!el) return;
  const info = summary || {};
  el.innerHTML = [
    stagePillHtml('탭', info.tabLabel || '-', ''),
    stagePillHtml('선택', info.selectionLabel || '선택 없음', info.hasSelection ? 'good' : 'muted'),
    stagePillHtml('결과', info.resultLabel || '-', ''),
    stagePillHtml('Jobs', info.jobLabel || '0', Number(info.jobCount || 0) > 0 ? 'warning' : 'good')
  ].join('');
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
  const docTopK = ensurePositiveInt(docTopKField?.value, '문서 Top-K', cfg.rag?.docTopKDefault || 8);
  const codeTopK = ensurePositiveInt(codeTopKField?.value, '코드 Top-K', cfg.rag?.codeTopKDefault || 8);
  const docMode = String(docModeField?.value || cfg.docIngest?.docStoreMode || '-').trim() || '-';
  const logLevel = String(logLevelField?.value || cfg.logging?.level || '-').trim() || '-';
  const analysisMode = String(analysisModeField?.value || cfg.rag?.agenticAnalysisMode || 'manual_only').trim() || 'manual_only';

  el.innerHTML = [
    metricCardHtml(
      'Upstream',
      upstreamReady ? 'Ready' : 'Setup',
      upstreamReady ? baseUrl : 'Base URL을 설정하세요.',
      upstreamReady ? 'good' : 'warning'
    ),
    metricCardHtml('Default Model', modelLabel, cfg.upstream?.profileId ? `profile ${cfg.upstream.profileId}` : '기본 프로필', ''),
    metricCardHtml('Token', tokenReady ? 'Stored' : 'Missing', tokenReady ? '저장 또는 적용된 토큰이 있습니다.' : '모델 동기화 전에 토큰을 확인하세요.', tokenReady ? 'good' : 'warning'),
    metricCardHtml('RAG Defaults', ragEnabled ? `${docTopK}/${codeTopK}` : 'Off', `doc/code Top-K · store ${docMode} · log ${logLevel}`, ragEnabled ? '' : 'warning'),
    metricCardHtml('KB Analysis', analysisMode, cfg.rag?.agenticAnalysisEnabled === false ? '비활성화됨' : '백그라운드 정리 작업 정책', cfg.rag?.agenticAnalysisEnabled === false || analysisMode === 'off' ? 'warning' : 'good')
  ].join('');
}

function renderKnowledgeWorkbench() {
  const sidebar = document.getElementById('knowledgeSidebar');
  const detail = document.getElementById('knowledgeDetail');
  if (!sidebar || !detail) return;

  document.querySelectorAll('[data-knowledge-tab]').forEach((button) => {
    const active = button.dataset.knowledgeTab === state.knowledgeTab;
    button.classList.toggle('active', active);
    button.classList.toggle('secondary', !active);
  });

  if (state.knowledgeTab === 'docs') {
    const docs = filteredDocSources();
    const selected = selectedDocSource();
    const analysisNotice = activeAnalysisNotice();
    const latestAnalysis = state.activeAnalysisResult && typeof state.activeAnalysisResult === 'object' ? state.activeAnalysisResult : null;
    const latestSummary = String(latestAnalysis?.summary?.global_summary || '').trim();
    const derivedDocCount = Array.isArray(state.analysisResults) ? state.analysisResults.length : 0;
    const totalDocs = Array.isArray(state.docSources) ? state.docSources.length : 0;
    const docLibraryCopy = state.knowledgeDocSearch.trim()
      ? `검색 결과 ${formatNumber(docs.length)}개 / 전체 ${formatNumber(totalDocs)}개`
      : `전체 ${formatNumber(totalDocs)}개 문서 source · ${formatNumber(totalKbChunks(state.kbStats?.doc))}개 청크`;
    sidebar.innerHTML = `
      <div class="knowledge-column-stack">
        <section class="knowledge-rail-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">ANALYSIS</p>
              <h3>지식 정리 백그라운드 작업</h3>
            </div>
            <span class="pill subtle">${esc(`${formatNumber(derivedDocCount)}개`)}</span>
          </div>
          <p class="panel-copy knowledge-section-copy">문서 전체 또는 선택 문서를 하나씩 읽어 요약, 태그, 엔티티, 중복 후보를 정리합니다.</p>
          <label class="field knowledge-body-field">
            <span>정리 목표</span>
            <textarea id="knowledgeAnalysisGoal" rows="4" placeholder="비워 두면 기본 목표로 전체 KB를 정리합니다.">${esc(state.analysisGoal)}</textarea>
          </label>
          <div class="toolbar wrap">
            <button type="button" data-doc-analysis-run="all">전체 정리 시작</button>
            <button type="button" class="secondary" data-doc-analysis-run="selected" ${selected ? '' : 'disabled'}>선택 문서 정리</button>
            ${
              latestAnalysis?.job_id
                ? `<button type="button" class="secondary" data-doc-analysis-apply="${escAttr(latestAnalysis.job_id)}">writeback 다시 적용</button>`
                : ''
            }
          </div>
          <span class="notice ${analysisNotice.tone}">${esc(analysisNotice.text)}</span>
          ${
            latestAnalysis
              ? `
                <details class="details-block">
                  <summary>마지막 정리 결과</summary>
                  <div class="field-grid two">
                    <article class="knowledge-fact">
                      <span>Job</span>
                      <strong>${esc(latestAnalysis.job_id || '-')}</strong>
                    </article>
                    <article class="knowledge-fact">
                      <span>Analyzed</span>
                      <strong>${esc(`${formatNumber(latestAnalysis?.stats?.read_count || 0)} / ${formatNumber(latestAnalysis?.stats?.source_count || 0)}`)}</strong>
                    </article>
                    <article class="knowledge-fact">
                      <span>Duplicates</span>
                      <strong>${esc(formatNumber((latestAnalysis?.duplicates || []).length))}</strong>
                    </article>
                    <article class="knowledge-fact">
                      <span>Updated</span>
                      <strong>${esc(safeDateLabel(latestAnalysis.completed_at))}</strong>
                    </article>
                  </div>
                  ${
                    latestSummary
                      ? `<p class="panel-copy knowledge-section-copy">${esc(latestSummary)}</p>`
                      : '<p class="empty-note">전역 요약이 아직 없습니다.</p>'
                  }
                  <div class="toolbar wrap">${renderValuePills(latestAnalysis?.summary?.top_tags || [])}</div>
                </details>
              `
              : ''
          }
        </section>

        <section class="knowledge-rail-panel">
          <div class="panel-head compact knowledge-section-head">
            <div>
              <p class="eyebrow">DOC SOURCES</p>
              <h3>문서 라이브러리</h3>
            </div>
            <span class="pill subtle">${esc(`${docs.length}개`)}</span>
          </div>
          <p class="panel-copy knowledge-section-copy">${esc(docLibraryCopy)}</p>
          <label class="field knowledge-search-field">
            <span>문서 검색</span>
            <input id="knowledgeDocSearch" placeholder="제목, source, 태그 검색" value="${escAttr(state.knowledgeDocSearch)}" />
          </label>
        </section>

        <section class="knowledge-collection">
          <div class="knowledge-record-list">
            ${
              docs.length
                ? docs
                    .map((row) => {
                      const active = String(row.source_uri || '') === String(state.selectedDocSourceUri || '') ? 'active' : '';
                      const staleLabel = row.reindex_required ? ' · reindex 필요' : '';
                      return `
                        <article class="knowledge-record ${active}">
                          <button type="button" class="knowledge-record-main" data-doc-source-uri="${escAttr(row.source_uri)}">
                            <span class="knowledge-record-kicker">${esc(docSourceTypeLabel(row.source_type))}</span>
                            <strong class="knowledge-record-title">${esc(row.title || row.source_uri)}</strong>
                            <span class="knowledge-record-sub">${esc(row.source_uri)}</span>
                            <span class="knowledge-record-meta">${esc(`${row.child_chunks || 0} chunks · ${safeDateLabel(row.updated_at)}${staleLabel}`)}</span>
                            <span class="knowledge-record-preview">${esc(row.preview_text || '미리보기 없음')}</span>
                          </button>
                          <div class="knowledge-record-actions">
                            <button type="button" class="secondary slim-btn" data-doc-edit="${escAttr(row.source_uri)}">편집</button>
                            <button type="button" class="danger slim-btn" data-doc-delete="${escAttr(row.source_uri)}">삭제</button>
                          </div>
                        </article>
                      `;
                    })
                    .join('')
                : `<p class="empty-note">${state.knowledgeDocSearch.trim() ? '검색 결과가 없습니다.' : '문서가 아직 없습니다.'}</p>`
            }
          </div>
        </section>
      </div>
    `;

    detail.innerHTML = selected
      ? `
          <article class="knowledge-editor-panel">
            <div class="panel-head knowledge-editor-head">
              <div>
                <p class="eyebrow">DOC DETAIL</p>
                <h2>${esc(selected.title || selected.source_uri)}</h2>
                <p class="panel-copy knowledge-editor-copy">${esc(
                  selected.content_editable
                    ? '텍스트 문서는 제목, 태그, 본문을 바로 수정할 수 있습니다.'
                    : '파일과 URL 문서는 제목과 태그를 수정하고, 원본 source에서 다시 수집할 수 있습니다.'
                )}</p>
              </div>
              <span class="pill subtle">${esc(docSourceTypeLabel(selected.source_type))}</span>
            </div>
            <div class="knowledge-fact-strip">
              <article class="knowledge-fact">
                <span>Source</span>
                <strong>${esc(selected.source_uri)}</strong>
              </article>
              <article class="knowledge-fact">
                <span>Chunks</span>
                <strong>${esc(`${selected.parent_chunks || 0} parent · ${selected.child_chunks || 0} child`)}</strong>
              </article>
              <article class="knowledge-fact">
                <span>Updated</span>
                <strong>${esc(safeDateLabel(selected.updated_at))}</strong>
              </article>
            </div>
            ${
              selected.reindex_required
                ? `
                  <span class="notice warning">현재 retrieval 설정과 인덱스가 다릅니다. ${esc(selected.index_stale_reason || '재색인이 필요합니다.')}</span>
                `
                : ''
            }
            <div class="field-grid two">
              <label class="field">
                <span>문서 제목</span>
                <input id="docDetailTitle" value="${escAttr(selected.title)}" />
              </label>
              <label class="field">
                <span>태그</span>
                <input id="docDetailTags" value="${escAttr(summarizeTags(selected.tags))}" placeholder="쉼표로 구분" />
              </label>
              <label class="field two-col">
                <span>Source</span>
                <input id="docDetailSourceUri" value="${escAttr(selected.source_uri)}" readonly />
              </label>
            </div>
            <label class="field knowledge-body-field">
              <span>${selected.content_editable ? '문서 본문' : '문서 미리보기'}</span>
              <textarea id="docDetailContent" rows="16" ${selected.content_editable ? '' : 'readonly'}>${esc(selected.content || '')}</textarea>
            </label>
            <section class="knowledge-rail-panel">
              <div class="panel-head compact knowledge-section-head">
                <div>
                  <p class="eyebrow">AUTO ANALYSIS</p>
                  <h3>자동 정리 결과</h3>
                </div>
                <span class="pill subtle">${esc(selected.analysis_confidence ? formatPercent(Number(selected.analysis_confidence) * 100) : 'n/a')}</span>
              </div>
              ${
                selected.analysis_summary
                  ? `
                    <p class="panel-copy knowledge-section-copy">${esc(selected.analysis_summary)}</p>
                    <div class="knowledge-fact-strip">
                      <article class="knowledge-fact">
                        <span>Updated</span>
                        <strong>${esc(safeDateLabel(selected.analysis_updated_at))}</strong>
                      </article>
                      <article class="knowledge-fact">
                        <span>Job</span>
                        <strong>${esc(selected.analysis_job_id || '-')}</strong>
                      </article>
                      <article class="knowledge-fact">
                        <span>Duplicate</span>
                        <strong>${esc(selected.duplicate_cluster_id ? `${selected.duplicate_cluster_id} (${selected.duplicate_cluster_size || 0})` : 'none')}</strong>
                      </article>
                    </div>
                    <label class="field">
                      <span>분석 태그</span>
                      <div class="toolbar wrap">${renderValuePills(selected.analysis_tags || [])}</div>
                    </label>
                    <label class="field">
                      <span>주제</span>
                      <div class="toolbar wrap">${renderValuePills(selected.analysis_topics || [])}</div>
                    </label>
                    <label class="field">
                      <span>엔티티</span>
                      <div class="toolbar wrap">${renderValuePills(selected.analysis_entities || [])}</div>
                    </label>
                  `
                  : `
                    <p class="empty-note">이 문서에는 아직 자동 정리 결과가 없습니다.</p>
                    <div class="toolbar wrap">
                      <button type="button" class="secondary" data-doc-analysis-run="selected">선택 문서 정리</button>
                    </div>
                  `
              }
            </section>
            <div class="toolbar wrap knowledge-detail-actions">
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
          </article>
        `
      : `
          <div class="knowledge-empty-state">
            <p class="eyebrow">DOC DETAIL</p>
            <h2>문서를 선택하세요</h2>
            <p class="panel-copy">왼쪽 라이브러리에서 문서를 고르면 여기서 바로 수정하거나 삭제할 수 있습니다.</p>
            <div class="toolbar wrap">
              <button type="button" data-knowledge-open-modal="docs">문서 추가</button>
            </div>
          </div>
        `;
    renderKnowledgeStageSummary({
      tabLabel: '문서',
      selectionLabel: selected?.title || selected?.source_uri || '선택 없음',
      hasSelection: Boolean(selected),
      resultLabel: `${formatNumber(docs.length)} / ${formatNumber(totalDocs)}`,
      jobLabel: formatNumber(activeJobCount()),
      jobCount: activeJobCount()
    });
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
  const manualCopy = state.knowledgeCodeSearch.trim()
    ? `검색 결과 ${formatNumber(manualEntries.length)}개 / 전체 ${formatNumber(totalManualEntries)}개`
    : `전체 ${formatNumber(totalManualEntries)}개 수동 코드 항목`;
  const repoCopy = state.knowledgeCodeSearch.trim()
    ? `검색 결과 ${formatNumber(repos.length)}개 / 전체 ${formatNumber(totalRepos)}개`
    : `전체 ${formatNumber(totalRepos)}개 레포 인덱스`;

  sidebar.innerHTML = `
    <div class="knowledge-column-stack">
      <section class="knowledge-rail-panel">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">CODE SOURCES</p>
            <h3>코드 라이브러리</h3>
          </div>
          <span class="pill subtle">${esc(`${manualEntries.length + repos.length}개`)}</span>
        </div>
        <p class="panel-copy knowledge-section-copy">수동 코드와 레포 인덱스를 같은 검색 흐름으로 탐색하고, 오른쪽 작업면에서 각각 편집하거나 재인덱싱합니다.</p>
        <label class="field knowledge-search-field">
          <span>코드 검색</span>
          <input id="knowledgeCodeSearch" placeholder="파일, 심볼, repo 검색" value="${escAttr(state.knowledgeCodeSearch)}" />
        </label>
      </section>

      <section class="knowledge-collection">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">MANUAL</p>
            <h3>수동 코드</h3>
          </div>
          <span class="pill subtle">${esc(`${manualEntries.length}개`)}</span>
        </div>
        <p class="panel-copy knowledge-section-copy">${esc(manualCopy)}</p>
        <div class="knowledge-record-list">
          ${
            manualEntries.length
              ? manualEntries
                  .map((row) => {
                    const active =
                      state.selectedCodeKind !== 'repo' && String(row.entry_id || '') === String(state.selectedManualCodeEntryId || '')
                        ? 'active'
                        : '';
                    const staleLabel = row.reindex_required ? ' · reindex 필요' : '';
                    return `
                      <article class="knowledge-record ${active}">
                        <button type="button" class="knowledge-record-main" data-manual-code-entry="${escAttr(row.entry_id)}">
                          <span class="knowledge-record-kicker">${esc(row.language || 'text')}</span>
                          <strong class="knowledge-record-title">${esc(row.path)}</strong>
                          <span class="knowledge-record-meta">${esc(`${row.start_line}-${row.end_line} · ${safeDateLabel(row.updated_at)}${staleLabel}`)}</span>
                          <span class="knowledge-record-preview">${esc(row.preview_text || '미리보기 없음')}</span>
                        </button>
                        <div class="knowledge-record-actions">
                          <button type="button" class="secondary slim-btn" data-code-edit="${escAttr(row.entry_id)}">편집</button>
                          <button type="button" class="danger slim-btn" data-code-delete="${escAttr(row.entry_id)}">삭제</button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')
              : `<p class="empty-note">${state.knowledgeCodeSearch.trim() ? '검색 결과가 없습니다.' : '수동 코드가 없습니다.'}</p>`
          }
        </div>
      </section>

      <section class="knowledge-collection">
        <div class="panel-head compact knowledge-section-head">
          <div>
            <p class="eyebrow">REPOS</p>
            <h3>인덱싱된 레포</h3>
          </div>
          <span class="pill subtle">${esc(`${repos.length}개`)}</span>
        </div>
        <p class="panel-copy knowledge-section-copy">${esc(repoCopy)}</p>
        <div class="knowledge-record-list">
          ${
            repos.length
              ? repos
                  .map((row) => {
                    const active =
                      state.selectedCodeKind === 'repo' && String(row.repo_root || '') === String(state.selectedRepoRoot || '')
                        ? 'active'
                        : '';
                    const staleLabel = row.reindex_required ? ' · reindex 필요' : '';
                    return `
                      <article class="knowledge-record ${active}">
                        <button type="button" class="knowledge-record-main" data-repo-root="${escAttr(row.repo_root)}">
                          <span class="knowledge-record-kicker">repo index</span>
                          <strong class="knowledge-record-title">${esc(row.repo_root)}</strong>
                          <span class="knowledge-record-meta">${esc(`${row.file_count || 0} files · ${row.chunk_count || 0} chunks · ${safeDateLabel(row.updated_at)}${staleLabel}`)}</span>
                          <span class="knowledge-record-preview">${esc((row.sample_files || []).join(', ') || '샘플 파일 없음')}</span>
                        </button>
                        <div class="knowledge-record-actions">
                          <button type="button" class="secondary slim-btn" data-repo-manage="${escAttr(row.repo_root)}">관리</button>
                          <button type="button" class="danger slim-btn" data-repo-delete="${escAttr(row.repo_root)}">제거</button>
                        </div>
                      </article>
                    `;
                  })
                  .join('')
              : `<p class="empty-note">${state.knowledgeCodeSearch.trim() ? '검색 결과가 없습니다.' : '인덱싱된 레포가 없습니다.'}</p>`
          }
        </div>
      </section>
    </div>
  `;

  if (showManualDetail) {
    detail.innerHTML = `
      <article class="knowledge-editor-panel">
        <div class="panel-head knowledge-editor-head">
          <div>
            <p class="eyebrow">MANUAL DETAIL</p>
            <h2>${esc(showManualDetail.path || '수동 코드 편집')}</h2>
            <p class="panel-copy knowledge-editor-copy">직접 저장한 스니펫을 수정하면 코드 KB에 즉시 반영됩니다.</p>
          </div>
          <span class="pill subtle">${esc(showManualDetail.language || 'text')}</span>
        </div>
        <div class="knowledge-fact-strip">
          <article class="knowledge-fact">
            <span>Language</span>
            <strong>${esc(showManualDetail.language || 'text')}</strong>
          </article>
          <article class="knowledge-fact">
            <span>Range</span>
            <strong>${esc(`${showManualDetail.start_line}-${showManualDetail.end_line}`)}</strong>
          </article>
          <article class="knowledge-fact">
            <span>Updated</span>
            <strong>${esc(safeDateLabel(showManualDetail.updated_at))}</strong>
          </article>
        </div>
        ${
          showManualDetail.reindex_required
            ? `
              <span class="notice warning">현재 retrieval 설정과 인덱스가 다릅니다. ${esc(showManualDetail.index_stale_reason || '재임베드가 필요합니다.')}</span>
            `
            : ''
        }
        <div class="field-grid two">
          <label class="field">
            <span>파일 경로</span>
            <input id="codeDetailPath" value="${escAttr(showManualDetail.path)}" />
          </label>
          <label class="field">
            <span>언어</span>
            <input id="codeDetailLanguage" value="${escAttr(showManualDetail.language)}" />
          </label>
          <label class="field two-col">
            <span>심볼 키워드</span>
            <input id="codeDetailSymbols" value="${escAttr(showManualDetail.symbols)}" />
          </label>
        </div>
        <label class="field knowledge-body-field">
          <span>코드 스니펫</span>
          <textarea id="codeDetailSnippet" rows="18">${esc(showManualDetail.snippet)}</textarea>
        </label>
        <div class="toolbar wrap knowledge-detail-actions">
          <button type="button" data-code-save="${escAttr(showManualDetail.entry_id)}">저장</button>
          ${
            showManualDetail.reindex_required
              ? `<button type="button" class="secondary" data-code-reindex="${escAttr(showManualDetail.entry_id)}">현재 설정으로 재임베드</button>`
              : ''
          }
          <button type="button" class="danger" data-code-delete="${escAttr(showManualDetail.entry_id)}">삭제</button>
        </div>
      </article>
    `;
    renderKnowledgeStageSummary({
      tabLabel: '코드',
      selectionLabel: showManualDetail.path || '수동 코드',
      hasSelection: true,
      resultLabel: `${formatNumber(manualEntries.length + repos.length)} / ${formatNumber(totalManualEntries + totalRepos)}`,
      jobLabel: formatNumber(activeJobCount()),
      jobCount: activeJobCount()
    });
    return;
  }

  if (showRepoDetail) {
    detail.innerHTML = `
      <article class="knowledge-editor-panel">
        <div class="panel-head knowledge-editor-head">
          <div>
            <p class="eyebrow">REPO DETAIL</p>
            <h2>${esc(showRepoDetail.repo_root)}</h2>
            <p class="panel-copy knowledge-editor-copy">레포 인덱스는 청크를 직접 수정하는 대신 재인덱싱하거나 제거하는 방식으로 관리합니다.</p>
          </div>
          <span class="pill subtle">${esc(`${showRepoDetail.file_count || 0} files`)}</span>
        </div>
        <div class="knowledge-fact-strip">
          <article class="knowledge-fact">
            <span>Files</span>
            <strong>${esc(formatNumber(showRepoDetail.file_count || 0))}</strong>
          </article>
          <article class="knowledge-fact">
            <span>Chunks</span>
            <strong>${esc(formatNumber(showRepoDetail.chunk_count || 0))}</strong>
          </article>
          <article class="knowledge-fact">
            <span>Updated</span>
            <strong>${esc(safeDateLabel(showRepoDetail.updated_at))}</strong>
          </article>
        </div>
        ${
          showRepoDetail.reindex_required
            ? `
              <span class="notice warning">현재 retrieval 설정과 인덱스가 다릅니다. ${esc(showRepoDetail.index_stale_reason || '전체 재인덱싱이 필요합니다.')}</span>
            `
            : ''
        }
        <label class="field">
          <span>레포 루트</span>
          <input id="repoDetailRoot" value="${escAttr(showRepoDetail.repo_root)}" readonly />
        </label>
        <label class="field knowledge-body-field">
          <span>샘플 파일</span>
          <textarea rows="10" readonly>${esc((showRepoDetail.sample_files || []).join('\n'))}</textarea>
        </label>
        <div class="toolbar wrap knowledge-detail-actions">
          <button type="button" data-repo-reindex-quick="${escAttr(showRepoDetail.repo_root)}">빠른 인덱싱</button>
          <button type="button" class="secondary" data-repo-reindex-full="${escAttr(showRepoDetail.repo_root)}">전체 재인덱싱</button>
          <button type="button" class="danger" data-repo-delete="${escAttr(showRepoDetail.repo_root)}">인덱스 제거</button>
        </div>
      </article>
    `;
    renderKnowledgeStageSummary({
      tabLabel: '코드',
      selectionLabel: showRepoDetail.repo_root || '레포 인덱스',
      hasSelection: true,
      resultLabel: `${formatNumber(manualEntries.length + repos.length)} / ${formatNumber(totalManualEntries + totalRepos)}`,
      jobLabel: formatNumber(activeJobCount()),
      jobCount: activeJobCount()
    });
    return;
  }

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
  renderKnowledgeStageSummary({
    tabLabel: '코드',
    selectionLabel: '선택 없음',
    hasSelection: false,
    resultLabel: `${formatNumber(manualEntries.length + repos.length)} / ${formatNumber(totalManualEntries + totalRepos)}`,
    jobLabel: formatNumber(activeJobCount()),
    jobCount: activeJobCount()
  });
}

function renderKnowledgeModal() {
  const host = document.getElementById('knowledgeModalHost');
  if (!host) return;

  if (!state.knowledgeModalOpen) {
    host.innerHTML = '';
    return;
  }

  if (state.knowledgeModalKind === 'docs') {
    host.innerHTML = `
      <div class="knowledge-modal-backdrop">
        <section class="knowledge-modal-card" role="dialog" aria-modal="true" aria-label="문서 추가">
          <div class="panel-head">
            <div>
              <p class="eyebrow">ADD DOC</p>
              <h2>문서 추가</h2>
              <p class="panel-copy">기본 화면은 목록만 유지하고, 문서 추가는 이 팝업에서 처리합니다.</p>
            </div>
            <button type="button" class="secondary slim-btn" data-knowledge-close-modal="button">닫기</button>
          </div>
          <div class="segmented-control compact">
            <button type="button" class="secondary" data-doc-compose-mode="text">Text</button>
            <button type="button" class="secondary" data-doc-compose-mode="file">File</button>
            <button type="button" class="secondary" data-doc-compose-mode="url">URL</button>
          </div>
          <div class="knowledge-modal-body">
            ${
              state.docComposerMode === 'text'
                ? `
                  <div class="stack">
                    <div class="field-grid two">
                      <label class="field">
                        <span>문서 제목</span>
                        <input id="docCreateTitle" placeholder="예: 팀 운영 가이드" />
                      </label>
                      <label class="field">
                        <span>태그</span>
                        <input id="docCreateTags" placeholder="예: ops, runbook" />
                      </label>
                    </div>
                    <label class="field">
                      <span>텍스트 / Markdown</span>
                      <textarea id="docCreateText" rows="12" placeholder="붙여넣은 문서를 바로 저장합니다."></textarea>
                    </label>
                    <div class="toolbar wrap">
                      <button type="button" data-doc-create="text">문서 저장</button>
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
                          <input id="docCreateFilePath" value="./README.md" />
                        </label>
                        <label class="field">
                          <span>표시 제목</span>
                          <input id="docCreateFileTitle" placeholder="비워두면 파일명 사용" />
                        </label>
                        <label class="field">
                          <span>태그</span>
                          <input id="docCreateFileTags" placeholder="예: onboarding, spec" />
                        </label>
                      </div>
                      <div class="toolbar wrap">
                        <button type="button" data-doc-create="file">파일 수집</button>
                        <button type="button" class="secondary" data-knowledge-close-modal="cancel">취소</button>
                      </div>
                    </div>
                  `
                  : `
                    <div class="stack">
                      <div class="field-grid two">
                        <label class="field two-col">
                          <span>URL</span>
                          <input id="docCreateUrl" value="https://example.com/robots.txt" />
                        </label>
                        <label class="field">
                          <span>표시 제목</span>
                          <input id="docCreateUrlTitle" placeholder="비워두면 URL 사용" />
                        </label>
                        <label class="field">
                          <span>태그</span>
                          <input id="docCreateUrlTags" placeholder="예: faq, external" />
                        </label>
                      </div>
                      <div class="toolbar wrap">
                        <button type="button" data-doc-create="url">URL 수집</button>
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

  host.innerHTML = `
    <div class="knowledge-modal-backdrop">
      <section class="knowledge-modal-card" role="dialog" aria-modal="true" aria-label="코드 추가">
        <div class="panel-head">
          <div>
            <p class="eyebrow">ADD CODE</p>
            <h2>코드 추가</h2>
            <p class="panel-copy">수동 코드 조각을 저장하거나 repo 인덱싱을 시작할 수 있습니다.</p>
          </div>
          <button type="button" class="secondary slim-btn" data-knowledge-close-modal="button">닫기</button>
        </div>
        <div class="segmented-control compact">
          <button type="button" class="secondary" data-code-compose-mode="manual">Manual</button>
          <button type="button" class="secondary" data-code-compose-mode="repo">Repo</button>
        </div>
        <div class="knowledge-modal-body">
          ${
            state.codeComposerMode === 'manual'
              ? `
                <div class="stack">
                  <div class="field-grid two">
                    <label class="field">
                      <span>파일 경로</span>
                      <input id="codeCreatePath" value="src/provider.js" />
                    </label>
                    <label class="field">
                      <span>언어</span>
                      <input id="codeCreateLanguage" value="javascript" />
                    </label>
                    <label class="field two-col">
                      <span>심볼 키워드</span>
                      <input id="codeCreateSymbols" value="provider key read" />
                    </label>
                  </div>
                  <label class="field">
                    <span>코드 스니펫</span>
                    <textarea id="codeCreateSnippet" rows="14" placeholder="정확히 넣고 싶은 코드를 직접 저장합니다."></textarea>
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
                    <input id="repoCreateRoot" value="." />
                  </label>
                  <div class="toolbar wrap">
                    <button type="button" data-code-create="repo-quick">빠른 인덱싱</button>
                    <button type="button" class="secondary" data-code-create="repo-full">전체 재인덱싱</button>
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

function focusKnowledgeField(fieldId) {
  window.requestAnimationFrame(() => {
    const field = document.getElementById(fieldId);
    if (!field) return;
    field.focus();
    if (typeof field.select === 'function' && field.tagName === 'INPUT') {
      field.select();
    }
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
  renderOperationsHeroStats();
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
    renderOperationsHeroStats();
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
  renderOperationsHeroStats();
}

function syncChatControls() {
  setValue('workspaceModelSelect', state.model);
  setChecked('sessionRagEnabled', state.ragEnabled);
  setChecked('sessionStream', state.stream);
  setValue('sessionDocTopK', state.docTopK);
  setValue('sessionCodeTopK', state.codeTopK);
  renderModelSelect();
  renderSessionPresetButtons();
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
  setValue('adminEmbeddingProvider', cfg.rag?.embeddingProvider || 'openai_compatible');
  setValue('adminEmbeddingModel', cfg.rag?.embeddingModel || 'text-embedding-3-small');
  setValue('adminEmbeddingFallbackPolicy', cfg.rag?.embeddingFallbackPolicy || 'strict');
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
  setValue('adminUrlMaxBytes', cfg.docIngest?.urlMaxBytes || 20 * 1024 * 1024);
  setValue('adminRedirectLimit', cfg.docIngest?.redirectLimit || 5);
  setValue('adminConnectTimeoutMs', cfg.docIngest?.connectTimeoutMs || 5000);
  setValue('adminReadTimeoutMs', cfg.docIngest?.readTimeoutMs || 30000);

  setValue('adminLogLevel', cfg.logging?.level || 'INFO');
  setValue('adminLogRotateMaxBytes', cfg.logging?.rotateMaxBytes || 20 * 1024 * 1024);
  setValue('adminLogRotateMaxFiles', cfg.logging?.rotateMaxFiles || 5);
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
  cfg.rag.embeddingProvider = document.getElementById('adminEmbeddingProvider').value.trim() || 'openai_compatible';
  cfg.rag.embeddingModel = document.getElementById('adminEmbeddingModel').value.trim() || 'text-embedding-3-small';
  cfg.rag.embeddingFallbackPolicy = document.getElementById('adminEmbeddingFallbackPolicy').value.trim() || 'strict';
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
  cfg.docIngest.urlMaxBytes = ensurePositiveInt(document.getElementById('adminUrlMaxBytes').value, 'URL Max Bytes', 20 * 1024 * 1024);
  cfg.docIngest.redirectLimit = ensurePositiveInt(document.getElementById('adminRedirectLimit').value, 'Redirect Limit', 5);
  cfg.docIngest.connectTimeoutMs = ensurePositiveInt(document.getElementById('adminConnectTimeoutMs').value, 'Connect Timeout', 5000);
  cfg.docIngest.readTimeoutMs = ensurePositiveInt(document.getElementById('adminReadTimeoutMs').value, 'Read Timeout', 30000);

  cfg.logging.level = document.getElementById('adminLogLevel').value;
  cfg.logging.rotateMaxBytes = ensurePositiveInt(document.getElementById('adminLogRotateMaxBytes').value, 'Rotate Max Bytes', 20 * 1024 * 1024);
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
      ? '저장된 설정이 현재 실행 프로세스와 다릅니다. 백엔드 연결값과 토큰 적용값은 재시작 후 반영됩니다.'
      : '저장된 설정과 현재 실행 설정이 일치합니다.',
    state.configSnapshot.restartRequired ? 'warning' : 'good'
  );
  renderAdminOverview();
}

async function refreshStatus() {
  state.status = await window.appApi.getStatus();
  updateStatusBadge();
  renderKnowledgeSummary();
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
  const [stats, docSources, manualCodeEntries, indexedRepos] = await Promise.all(tasks);
  state.kbStats = stats;
  state.docSources = Array.isArray(docSources) ? docSources : [];
  state.manualCodeEntries = Array.isArray(manualCodeEntries) ? manualCodeEntries : [];
  state.indexedRepos = Array.isArray(indexedRepos) ? indexedRepos : [];
  reconcileKnowledgeSelection();
  renderKnowledgeSummary();
  renderKnowledgeWorkbench();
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

  renderThreadList();
  renderMessages({ forceScrollToBottom: Boolean(options.forceScrollToBottom) });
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
  renderJobs();
  renderOpsSummary();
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
  renderMessages({ forceScrollToBottom: true });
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
  renderMessages({ forceScrollToBottom: true });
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
    renderMessages();
  }
  if (event.error) {
    showChatNotice(`스트림 파싱 경고: ${event.error}`, 'warning');
  }
}

async function sendChat() {
  if (state.sending) return;
  const promptEl = document.getElementById('chatPrompt');
  if (!promptEl) return;
  const text = promptEl.value.trim();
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

    state.lastChatRaw = JSON.stringify(output, null, 2);
    setInfo('chatRawResult', state.lastChatRaw);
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
      renderMessages();
    } else {
      clearPendingStream();
      renderMessages();
      const message = output?.body?.error?.message || `HTTP ${output?.status || 'unknown'}`;
      showChatNotice(`요청 실패: ${message}`, 'danger');
    }
  } catch (err) {
    if (isChatAbortError(err)) {
      finalizeCanceledPendingChat();
      showChatNotice('응답 생성을 중단했습니다.', 'warning');
    } else {
      clearPendingStream();
      renderMessages();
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

async function saveAdminConfig() {
  try {
    const config = readConfigForm();
    state.configSnapshot = await window.appApi.saveRuntimeConfig({ config });
    syncConfigForm();
    setInfo('opsRawConfig', state.configSnapshot);
    showAdminNotice('설정을 저장했습니다. 백엔드 연결값과 토큰 적용값은 앱 재시작 후 반영됩니다.', 'warning');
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
    state.threadId = `thread-${Date.now()}`;
    state.messages = [];
    clearPendingStream();
    renderThreadList();
    renderMessages({ forceScrollToBottom: true });
    renderStatusSummary();
    showChatNotice(`새 스레드 생성: ${state.threadId}`, 'neutral');
    await persistActiveThreadId(state.threadId);
  });

  document.getElementById('threadList').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-thread-id]');
    if (!button) return;
    state.threadId = button.dataset.threadId;
    const current = state.threads.find((row) => row.threadId === state.threadId);
    state.messages = current ? current.messages : [];
    clearPendingStream();
    renderThreadList();
    renderMessages({ forceScrollToBottom: true });
    renderStatusSummary();
    await persistActiveThreadId(state.threadId);
  });
  document.getElementById('threadSearch').addEventListener('input', (event) => {
    state.threadQuery = event.target.value || '';
    renderThreadList();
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
  document.getElementById('sessionCodeTopK').addEventListener('change', (event) => {
    state.codeTopK = normalizeSessionTuningValue(event.target.value, state.codeTopK);
    syncChatControls();
  });
  document.getElementById('refreshModelListBtn').addEventListener('click', () => {
    refreshRuntimeModels().catch((err) => {
      state.modelOptionsError = err.message;
      renderModelSelect();
    });
  });
  document.getElementById('toggleWorkspaceStatusBtn').addEventListener('click', () => {
    state.workspaceStatusExpanded = !state.workspaceStatusExpanded;
    syncWorkspaceStatusPanel();
  });

  document.getElementById('sendChatBtn').addEventListener('click', () => {
    if (state.sending) {
      cancelActiveChat();
      return;
    }
    sendChat();
  });
  document.getElementById('clearChatPromptBtn').addEventListener('click', () => {
    const promptEl = document.getElementById('chatPrompt');
    if (!promptEl) return;
    promptEl.value = '';
    promptEl.focus();
  });
  document.getElementById('chatPrompt').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (state.sending) return;
      sendChat();
    }
  });
  document.querySelectorAll('[data-session-preset]').forEach((button) => {
    button.addEventListener('click', () => applySessionPreset(button.dataset.sessionPreset));
  });

  const knowledgeView = document.getElementById('view-knowledge');
  knowledgeView.addEventListener('input', (event) => {
    if (event.target.id === 'knowledgeAnalysisGoal') {
      state.analysisGoal = event.target.value || '';
      return;
    }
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
      renderKnowledgeWorkbench();
      renderKnowledgeModal();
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

    const analysisApplyButton = event.target.closest('[data-doc-analysis-apply]');
    if (analysisApplyButton) {
      const jobId = analysisApplyButton.dataset.docAnalysisApply || '';
      runIngestAction(async () => window.appApi.applyAnalysisWriteback({ kbId: 'default', jobId }));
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

    const docEditButton = event.target.closest('[data-doc-edit]');
    if (docEditButton) {
      state.selectedDocSourceUri = docEditButton.dataset.docEdit || '';
      renderKnowledgeWorkbench();
      focusKnowledgeField('docDetailTitle');
      return;
    }

    const docSelectButton = event.target.closest('[data-doc-source-uri]');
    if (docSelectButton) {
      state.selectedDocSourceUri = docSelectButton.dataset.docSourceUri || '';
      renderKnowledgeWorkbench();
      return;
    }

    const manualEditButton = event.target.closest('[data-code-edit]');
    if (manualEditButton) {
      state.selectedCodeKind = 'manual';
      state.selectedManualCodeEntryId = manualEditButton.dataset.codeEdit || '';
      renderKnowledgeWorkbench();
      focusKnowledgeField('codeDetailPath');
      return;
    }

    const manualSelectButton = event.target.closest('[data-manual-code-entry]');
    if (manualSelectButton) {
      state.selectedCodeKind = 'manual';
      state.selectedManualCodeEntryId = manualSelectButton.dataset.manualCodeEntry || '';
      renderKnowledgeWorkbench();
      return;
    }

    const repoManageButton = event.target.closest('[data-repo-manage]');
    if (repoManageButton) {
      state.selectedCodeKind = 'repo';
      state.selectedRepoRoot = repoManageButton.dataset.repoManage || '';
      renderKnowledgeWorkbench();
      focusKnowledgeField('repoDetailRoot');
      return;
    }

    const repoSelectButton = event.target.closest('[data-repo-root]');
    if (repoSelectButton) {
      state.selectedCodeKind = 'repo';
      state.selectedRepoRoot = repoSelectButton.dataset.repoRoot || '';
      renderKnowledgeWorkbench();
      return;
    }

    const docCreateButton = event.target.closest('[data-doc-create]');
    if (docCreateButton) {
      const mode = docCreateButton.dataset.docCreate;
      runIngestAction(async () => {
        if (mode === 'text') {
          const title = document.getElementById('docCreateTitle')?.value?.trim() || 'manual-doc';
          const text = document.getElementById('docCreateText')?.value || '';
          const tags = parseTags(document.getElementById('docCreateTags')?.value || '');
          return window.appApi.addDocChunk({
            kbId: 'default',
            sourceUri: `paste://${Date.now()}`,
            title,
            text,
            tags
          });
        }
        if (mode === 'file') {
          const filePath = document.getElementById('docCreateFilePath')?.value?.trim() || '';
          const title = document.getElementById('docCreateFileTitle')?.value?.trim() || '';
          const tags = parseTags(document.getElementById('docCreateFileTags')?.value || '');
          return window.appApi.ingestFile({ kbId: 'default', filePath, title, tags });
        }
        const url = document.getElementById('docCreateUrl')?.value?.trim() || '';
        const title = document.getElementById('docCreateUrlTitle')?.value?.trim() || '';
        const tags = parseTags(document.getElementById('docCreateUrlTags')?.value || '');
        return window.appApi.ingestUrl({ kbId: 'default', url, title, tags });
      }, { closeKnowledgeModal: true });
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
      const sourceUri = docRefreshButton.dataset.docRefresh || '';
      runIngestAction(async () =>
        window.appApi.updateDocSource({
          kbId: 'default',
          sourceUri,
          title: document.getElementById('docDetailTitle')?.value?.trim() || '',
          tags: parseTags(document.getElementById('docDetailTags')?.value || '')
        })
      );
      return;
    }

    const docReindexButton = event.target.closest('[data-doc-reindex]');
    if (docReindexButton) {
      const sourceUri = docReindexButton.dataset.docReindex || '';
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
      runIngestAction(async () => {
        if (mode === 'manual') {
          const snippet = document.getElementById('codeCreateSnippet')?.value || '';
          return window.appApi.saveManualCodeEntry({
            codeKbId: 'default',
            path: document.getElementById('codeCreatePath')?.value?.trim() || 'src/example.js',
            startLine: 1,
            endLine: Math.max(1, snippet.split('\n').length),
            language: document.getElementById('codeCreateLanguage')?.value?.trim() || 'text',
            symbols: document.getElementById('codeCreateSymbols')?.value?.trim() || '',
            snippet
          });
        }
        const repoRoot = document.getElementById('repoCreateRoot')?.value?.trim() || '.';
        return window.appApi.indexRepo({ codeKbId: 'default', repoRoot, fullReindex: mode === 'repo-full' });
      }, { closeKnowledgeModal: true });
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
          symbols: document.getElementById('codeDetailSymbols')?.value?.trim() || '',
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
          symbols: document.getElementById('codeDetailSymbols')?.value?.trim() || '',
          snippet
        });
      });
      return;
    }

    const repoQuickButton = event.target.closest('[data-repo-reindex-quick]');
    if (repoQuickButton) {
      const repoRoot = repoQuickButton.dataset.repoReindexQuick || '';
      runIngestAction(async () => window.appApi.indexRepo({ codeKbId: 'default', repoRoot, fullReindex: false }));
      return;
    }

    const repoFullButton = event.target.closest('[data-repo-reindex-full]');
    if (repoFullButton) {
      const repoRoot = repoFullButton.dataset.repoReindexFull || '';
      runIngestAction(async () => window.appApi.indexRepo({ codeKbId: 'default', repoRoot, fullReindex: true }));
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
  document.getElementById('adminModelSelect').addEventListener('change', () => {
    renderAdminModelCatalog();
  });
  [
    'adminBaseUrl',
    'adminRagEnabledDefault',
    'adminDocTopKDefault',
    'adminCodeTopKDefault',
    'adminAgenticAnalysisEnabled',
    'adminAgenticAnalysisMode',
    'adminDocStoreMode',
    'adminLogLevel'
  ].forEach((id) => {
    document.getElementById(id).addEventListener('input', renderAdminOverview);
    document.getElementById(id).addEventListener('change', renderAdminOverview);
  });

  document.getElementById('saveUpstreamToken').addEventListener('click', async () => {
    try {
      const profileId = currentProfileId();
      const token = document.getElementById('upstreamToken').value;
      await window.appApi.saveUpstreamToken({ profileId, token });
      document.getElementById('upstreamToken').value = '';
      await Promise.all([refreshTokenMeta(), refreshStatus()]);
      await refreshAdminModelCatalog(buildModelCatalogRequestFromForm());
      showAdminNotice('토큰을 암호화 파일로 저장했습니다. 모델 동기화에는 바로 사용되지만 채팅 경로에는 앱 재시작 후 반영됩니다.', 'warning');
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
  updateStatusBadge();
  showAdminNotice(`초기화 실패: ${err.message}`, 'danger');
  showChatNotice(`초기화 실패: ${err.message}`, 'danger');
});
