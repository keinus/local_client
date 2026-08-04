const {
  esc,
  escAttr,
  formatTime,
  formatNumber,
  formatCharsCompact,
  formatBytesCompact,
  parseStructuredText,
  compactJsonPreview
} = require('../../shared/format');
const {
  setInfo,
  setValue,
  setNotice
} = require('../../shared/dom');
const { BYTES_PER_MB } = require('../../shared/attachments');

const MAX_CONTEXT_BUDGET_CHARS = 1000000;
const MIN_UPSTREAM_MAX_BYTES = 32768;
const MAX_UPSTREAM_MAX_BYTES = 8 * BYTES_PER_MB;
const DEFAULT_UPSTREAM_MAX_BYTES = 100 * 1024;

const ADMIN_SECTIONS = Object.freeze([
  { key: 'runtime', label: '연결', detail: 'Upstream 모델과 토큰' },
  { key: 'retrieval', label: 'RAG', detail: '검색 기본값과 vector' },
  { key: 'skills', label: 'Skills', detail: 'Built-in and user skills' },
  { key: 'tools', label: 'Agentic Tools', detail: 'Tool policies and processes' },
  { key: 'mcp', label: 'MCP', detail: 'Servers and packages' },
  { key: 'history', label: 'History', detail: '질의와 응답 검토' },
  { key: 'advanced', label: '고급', detail: '세부 튜닝' }
]);

function createAdminView({
  state,
  getCurrentConfig,
  modelService,
  configHelpers,
  agenticAdminView,
  jobsView,
  threadDisplayTitle
}) {
  const {
    fallbackModelId,
    availableAdminModelRecords,
    findAdminModelRecord,
    findModelRecord
  } = modelService;
  const {
    previewMegabytesToBytes,
    previewPositiveInt,
    syncAdminRangePair
  } = configHelpers;
  const {
    adminSkillsHtml,
    adminAgenticToolsHtml,
    adminMcpManagementHtml,
    renderAdminSkills
  } = agenticAdminView;
  const {
    adminMiniStatHtml,
    formatCompactJobDuration,
    renderOpsSummary,
    renderAdminVectorStatus
  } = jobsView;

  function currentConfig() {
    return getCurrentConfig();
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

  function selectHistoryReviewThread({
    groups,
    preferredThreadId = '',
    fallbackThreadId = ''
  }) {
    return resolveHistoryReviewThreadId(groups, preferredThreadId, fallbackThreadId);
  }

  function showAdminNotice(text, tone = 'neutral') {
    setNotice('adminNotice', text, tone);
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

  function mountAdminView() {
    const admin = document.getElementById('view-admin');
    if (!admin) return;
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

  function renderAdminView() {
    renderAdminUi();
    renderAdminOverview();
  }

  return {
    mount: mountAdminView,
    render: renderAdminView,
    renderAdminUi,
    renderAdminOverview,
    renderAdminModelCatalog,
    renderTokenMeta,
    selectHistoryReviewThread,
    renderAdminHistoryReview,
    showAdminNotice,
    renderOpsSummary,
    renderAdminVectorStatus
  };
}

module.exports = { createAdminView };

