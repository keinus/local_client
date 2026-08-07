const {
  compactJsonPreview,
  esc,
  escAttr,
  formatNumber,
  formatTime,
  parseStructuredText
} = require('../../../shared/format');

function createAdminRecordsPage({ state, threadDisplayTitle }) {
  function recordsMiniStatHtml(title, value, note = '', tone = '') {
    return `
      <article class="admin-mini-stat ${tone}">
        <span class="admin-mini-stat-label">${esc(title)}</span>
        <strong class="admin-mini-stat-value">${esc(value)}</strong>
        <span class="admin-mini-stat-note">${esc(note)}</span>
      </article>
    `;
  }

  function recordsStructuredSummary(value) {
    if (Array.isArray(value)) return `array ${formatNumber(value.length)}`;
    if (value && typeof value === 'object') return `object ${formatNumber(Object.keys(value).length)} fields`;
    if (typeof value === 'string') return `text ${formatNumber(value.length)} chars`;
    if (value == null) return 'null';
    return typeof value;
  }

  function recordsStructuredScalarHtml(value) {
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

  function recordsStructuredValueHtml(value, depth = 0) {
    if (!value || typeof value !== 'object') return recordsStructuredScalarHtml(value);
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
                ? `<details><summary>${esc(recordsStructuredSummary(item))}</summary>${recordsStructuredValueHtml(item, depth + 1)}</details>`
                : recordsStructuredScalarHtml(item)}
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
            <dd>${item && typeof item === 'object'
              ? `<details><summary>${esc(recordsStructuredSummary(item))}</summary>${recordsStructuredValueHtml(item, depth + 1)}</details>`
              : recordsStructuredScalarHtml(item)}</dd>
          </div>
        `).join('')}
      </dl>
      ${entries.length > rows.length ? `<p class="history-json-more">+${esc(formatNumber(entries.length - rows.length))}개 필드 생략</p>` : ''}
    `;
  }

  function recordsRoleLabel(role) {
    const value = String(role || '');
    if (value === 'user') return 'User';
    if (value === 'assistant') return 'Assistant';
    if (value === 'system') return 'System';
    if (value === 'tool') return 'Tool';
    return value || 'Message';
  }

  function recordsContentText(message) {
    return String(message?.content || '').trim();
  }

  function recordsContentPreview(message, maxChars = 160) {
    const text = recordsContentText(message).replace(/\s+/g, ' ').trim();
    if (!text) return '(empty)';
    return text.length > maxChars
      ? `${text.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`
      : text;
  }

  function recordsMessageContentHtml(message, options = {}) {
    const content = String(message?.content || '');
    const parsed = parseStructuredText(content);
    if (parsed.ok) {
      return `
        <div class="history-structured-content">
          <div class="history-structured-head"><strong>Structured content</strong><span>${esc(recordsStructuredSummary(parsed.value))}</span></div>
          ${recordsStructuredValueHtml(parsed.value)}
        </div>
      `;
    }
    const maxChars = Number.isFinite(Number(options.maxChars)) ? Number(options.maxChars) : 6000;
    const preview = content.length > maxChars
      ? `${content.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`
      : content;
    return `<p class="history-message-text">${esc(preview || '(empty)')}</p>`;
  }

  function recordsMetadataHtml(message) {
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : {};
    const keys = Object.keys(metadata);
    if (!keys.length) return '';
    return `
      <details class="details-block history-message-details">
        <summary>Metadata · ${esc(formatNumber(keys.length))} fields</summary>
        ${recordsStructuredValueHtml(metadata)}
      </details>
    `;
  }

  function recordsMessageReviewHtml(message) {
    const role = String(message?.role || 'message');
    const metadata = message?.metadata_json && typeof message.metadata_json === 'object'
      ? message.metadata_json
      : {};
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
          <div><strong>${esc(recordsRoleLabel(role))}</strong><span>${esc(formatTime(message?.created_at))}</span></div>
          ${chips.length ? `<div class="history-chip-row">${chips.map((chip) => `<span>${esc(chip)}</span>`).join('')}</div>` : ''}
        </div>
        ${recordsMessageContentHtml(message)}
        ${recordsMetadataHtml(message)}
      </article>
    `;
  }

  function resolveRecordsReviewThreadId(groups, preferredThreadId = '', fallbackThreadId = '') {
    const rows = Array.isArray(groups) ? groups : [];
    const preferredId = String(preferredThreadId || '').trim();
    if (preferredId && rows.some((row) => row.threadId === preferredId)) return preferredId;
    const fallbackId = String(fallbackThreadId || '').trim();
    if (fallbackId && rows.some((row) => row.threadId === fallbackId)) return fallbackId;
    return rows[0]?.threadId || fallbackId || preferredId || 'default';
  }

  function buildRecordsReviewTurns(messages) {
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

  function recordsTurnMessageHtml(message, label, role) {
    if (!message) {
      return `<section class="history-turn-message ${escAttr(role)} muted"><div class="history-turn-message-head"><strong>${esc(label)}</strong></div><p class="history-message-text">(empty)</p></section>`;
    }
    return `
      <section class="history-turn-message ${escAttr(role)}">
        <div class="history-turn-message-head"><strong>${esc(label)}</strong><span>${esc(formatTime(message.created_at))}</span></div>
        ${recordsMessageContentHtml(message, { maxChars: 12000 })}
        ${recordsMetadataHtml(message)}
      </section>
    `;
  }

  function recordsTurnReviewHtml(turn, index) {
    const extras = Array.isArray(turn?.extras) ? turn.extras : [];
    return `
      <article class="history-turn-card">
        <div class="history-turn-head"><strong>Turn ${esc(formatNumber(index + 1))}</strong><span>${esc(formatTime(turn?.user?.created_at || turn?.assistant?.created_at || 0))}</span></div>
        ${recordsTurnMessageHtml(turn?.user, '사용자 질문', 'user')}
        ${recordsTurnMessageHtml(turn?.assistant, 'LLM 응답', 'assistant')}
        ${extras.length ? `<details class="details-block history-message-details"><summary>기타 메시지 ${esc(formatNumber(extras.length))}개</summary><div class="history-extra-message-list">${extras.map(recordsMessageReviewHtml).join('')}</div></details>` : ''}
      </article>
    `;
  }

  function renderRecordsHistoryReview(messages, groups, meta) {
    const host = document.getElementById('historyReview');
    if (!host) return;
    const rows = Array.isArray(messages) ? messages : [];
    const threadRows = Array.isArray(groups) ? groups : [];
    const selectedThreadId = resolveRecordsReviewThreadId(
      threadRows,
      state.historyReviewThreadId,
      state.threadId
    );
    state.historyReviewThreadId = selectedThreadId;
    const selectedThread = threadRows.find((row) => row.threadId === selectedThreadId) || null;
    const selectedMessages = selectedThread ? selectedThread.messages || [] : [];
    const turns = buildRecordsReviewTurns(selectedMessages);
    host.innerHTML = `
      <div class="model-meta-grid admin-history-summary">
        ${recordsMiniStatHtml('Threads', formatNumber(threadRows.length), selectedThread ? threadDisplayTitle(selectedThread) : '선택 없음', '')}
        ${recordsMiniStatHtml('Loaded Messages', formatNumber(rows.length), '최근 + 선택 thread', '')}
        ${recordsMiniStatHtml('Selected Turns', formatNumber(turns.length), `${formatNumber(selectedMessages.length)}개 메시지`, '')}
        ${recordsMiniStatHtml('Store', meta?.mode || '-', meta?.path || 'path 없음', '')}
      </div>
      <div class="admin-history-layout">
        <section class="admin-history-column">
          <div class="admin-subhead"><span>Threads</span><span class="pill subtle">${esc(formatNumber(threadRows.length))}</span></div>
          <div class="history-thread-list">
            ${threadRows.slice(0, 24).map((row) => `
              <button type="button" class="history-thread-card ${row.threadId === selectedThreadId ? 'active' : ''}" data-history-thread-id="${escAttr(row.threadId)}">
                <strong>${esc(threadDisplayTitle(row))}</strong>
                <span>${esc(recordsContentPreview([...(row.messages || [])].reverse().find((message) => ['user', 'assistant'].includes(String(message?.role || ''))) || {}, 140))}</span>
                <span>${esc(row.threadId)} · ${esc(formatNumber(row.messages?.length || 0))} messages · ${esc(formatTime(row.updatedAt))}</span>
              </button>
            `).join('') || '<p class="empty-note">저장된 thread가 없습니다.</p>'}
          </div>
        </section>
        <section class="admin-history-column wide">
          <div class="admin-subhead"><span>${esc(selectedThread ? threadDisplayTitle(selectedThread) : 'Conversation')}</span><span class="pill subtle">${esc(formatNumber(turns.length))} turns</span></div>
          <div class="history-message-list history-turn-list">${turns.map(recordsTurnReviewHtml).join('') || '<p class="empty-note">검토할 사용자 질문과 LLM 응답이 없습니다.</p>'}</div>
        </section>
      </div>
    `;
    renderRecordsStatus();
  }

  function selectRecordsHistoryReviewThread({
    groups,
    preferredThreadId = '',
    fallbackThreadId = ''
  }) {
    return resolveRecordsReviewThreadId(groups, preferredThreadId, fallbackThreadId);
  }

  function recordsLoggingHtml() {
    return `
      <section class="admin-settings-section" aria-labelledby="admin-logging-heading">
        <div class="admin-section-heading"><div><p class="eyebrow">LOGGING</p><h2 id="admin-logging-heading">로그 정책</h2></div></div>
        <div class="admin-settings-list">
          <label class="admin-setting-row" data-admin-setting-id="adminLogLevel">
            <span class="admin-setting-label"><strong>로그 상세 수준</strong><small id="adminLogLevelHint">DEBUG는 문제 분석용이며 로그가 더 빠르게 늘어납니다.</small></span>
            <span class="admin-setting-control"><select id="adminLogLevel" aria-describedby="adminLogLevelHint"><option value="OFF">OFF · 기록 안 함</option><option value="ERROR">ERROR · 오류만</option><option value="INFO">INFO · 일반 운영</option><option value="DEBUG">DEBUG · 상세 진단</option></select></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminLogRotateMaxBytes">
            <span class="admin-setting-label"><strong>로그 파일 최대 크기</strong><small id="adminLogRotateMaxBytesHint"></small></span>
            <span class="admin-setting-control admin-unit-input"><input id="adminLogRotateMaxBytes" type="number" min="1" step="1" value="20" aria-describedby="adminLogRotateMaxBytesHint" /><span class="admin-unit-pill">MB</span></span>
          </label>
          <label class="admin-setting-row" data-admin-setting-id="adminLogRotateMaxFiles">
            <span class="admin-setting-label"><strong>로그 보관 개수</strong><small id="adminLogRotateMaxFilesHint">로그 회전 후 보관할 파일 수입니다.</small></span>
            <span class="admin-setting-control"><input id="adminLogRotateMaxFiles" type="number" min="1" value="5" aria-describedby="adminLogRotateMaxFilesHint" /></span>
          </label>
        </div>
      </section>
    `;
  }

  function recordsPageHtml() {
    return `
      <section class="admin-page-panel" data-admin-page-panel="records" aria-labelledby="admin-records-page-title">
        <div class="admin-page-layout">
          <div class="admin-page-main">
            <header class="admin-page-heading"><p class="eyebrow">OPERATIONS</p><h1 id="admin-records-page-title">기록·로그</h1><p>저장된 대화 기록을 검토하고 진단 로그 정책을 관리합니다.</p></header>
            <section class="admin-settings-section admin-history-panel">
              <div class="admin-section-heading"><div><p class="eyebrow">HISTORY</p><h2>대화 기록 검토</h2></div><button type="button" id="refreshHistory" class="secondary">갱신</button></div>
              <div id="historyReview" class="admin-history-review"><p class="empty-note">히스토리를 불러오는 중입니다.</p></div>
              <pre id="historySummary" class="hidden"></pre>
            </section>
            ${recordsLoggingHtml()}
          </div>
          <aside class="admin-status-rail" data-admin-status-rail="records" aria-label="기록 상태"><div id="adminRecordsStatus"></div></aside>
        </div>
      </section>
    `;
  }

  function renderRecordsStatus() {
    const host = document.getElementById('adminRecordsStatus');
    if (!host) return;
    host.innerHTML = `
      <section class="admin-status-section">
        <p class="eyebrow">STORAGE</p>
        <h2>기록 상태</h2>
        <dl class="admin-status-list">
          <div><dt>저장소</dt><dd>${esc(state.historyMeta?.mode || state.status?.historyStoreMode || '-')}</dd></div>
          <div><dt>현재 Thread</dt><dd>${esc(state.historyReviewThreadId || state.threadId || '-')}</dd></div>
        </dl>
      </section>
    `;
  }

  return {
    html: recordsPageHtml,
    renderHistoryReview: renderRecordsHistoryReview,
    renderStatus: renderRecordsStatus,
    selectHistoryReviewThread: selectRecordsHistoryReviewThread
  };
}

module.exports = { createAdminRecordsPage };
