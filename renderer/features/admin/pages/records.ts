const {
  compactJsonPreview,
  esc,
  escAttr,
  formatNumber,
  formatTime,
  parseStructuredText
} = require('../../../shared/format');
const { replaceAdminHtml } = require('../interaction');
const { settingRow, numberSetting, sectionLink } = require('../settings-markup');

function createAdminRecordsPage({ state, threadDisplayTitle }) {
  const historyPageSize = 24;
  let visibleThreadCount = historyPageSize;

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
    const filter = document.getElementById('adminHistoryFilter');
    const dialog = document.getElementById('adminHistoryDialog');

    function renderRows(focusIndex = -1) {
      const query = filter.value.trim().toLowerCase();
      const matches = query ? threadRows.filter((row) => {
        const preview = recordsContentPreview(row.messages?.at(-1));
        return [threadDisplayTitle(row), row.threadId, preview].some((text) => String(text).toLowerCase().includes(query));
      }) : threadRows;
      const html = matches.slice(0, visibleThreadCount).map((row) => {
        const title = threadDisplayTitle(row);
        const count = row.messages?.length;
        const id = escAttr(row.threadId);
        return `
          <article class="admin-resource-row">
            <div class="admin-row-copy"><strong>${esc(title)}</strong><small>${esc(formatTime(row.updatedAt))}${count ? ` · 불러온 메시지 ${formatNumber(count)}개` : ` · ${esc(row.threadId)}`}</small></div>
            <div class="admin-row-actions"><button type="button" class="secondary" id="adminHistoryOpen-${id}" data-history-thread-id="${id}" aria-haspopup="dialog" aria-label="${escAttr(title)} 대화 보기">대화 보기</button></div>
          </article>
        `;
      }).join('');
      const more = matches.length > visibleThreadCount ? `<button type="button" id="adminHistoryMore" class="secondary">대화 더 보기 · ${formatNumber(matches.length - visibleThreadCount)}개 남음</button>` : '';
      const empty = query ? '일치하는 대화가 없습니다.' : '저장된 대화가 없습니다.';
      replaceAdminHtml(host, html ? html + more : `<p class="empty-note">${empty}</p>`);
      if (matches[focusIndex]) document.getElementById(`adminHistoryOpen-${matches[focusIndex].threadId}`)?.focus();
    }

    function renderDialog(thread) {
      const title = document.getElementById('adminHistoryDialogTitle');
      const body = document.getElementById('adminHistoryDialogBody');
      title.textContent = thread ? threadDisplayTitle(thread) : '저장된 대화';
      if (!thread) {
        replaceAdminHtml(body, '<p class="empty-note">이 대화가 저장된 목록에 없습니다.</p>');
        return;
      }
      const turns = buildRecordsReviewTurns(thread.messages);
      const empty = thread.threadId === selectedThreadId ? '검토할 메시지가 없습니다.' : '대화 기록을 불러오고 있습니다.';
      const storageOpen = body.dataset.threadId === thread.threadId && document.getElementById('adminHistoryStorage')?.open;
      replaceAdminHtml(body, `
        <p class="job-meta">${esc(thread.threadId)} · ${esc(formatTime(thread.updatedAt))} · 불러온 문답 ${formatNumber(turns.length)}개</p>
        <div class="history-message-list history-turn-list">${turns.map(recordsTurnReviewHtml).join('') || `<p class="empty-note">${empty}</p>`}</div>
        <details id="adminHistoryStorage" class="admin-advanced-disclosure" ${storageOpen ? 'open' : ''}>
          <summary id="adminHistoryStorageSummary">저장소 정보</summary>
          <div class="model-meta-grid admin-history-summary">
            ${recordsMiniStatHtml('대화', formatNumber(threadRows.length), '저장된 대화')}
            ${recordsMiniStatHtml('불러온 메시지', formatNumber(rows.length), '최근 대화와 선택한 대화')}
            ${recordsMiniStatHtml('선택한 문답', formatNumber(turns.length), `${formatNumber(thread.messages?.length || 0)}개 메시지`)}
            ${recordsMiniStatHtml('저장소', meta?.mode || '-', meta?.path || '')}
          </div>
        </details>
      `);
      body.dataset.threadId = thread.threadId;
    }

    filter.hidden = threadRows.length < 2 && !filter.value;
    filter.oninput = () => { visibleThreadCount = historyPageSize; renderRows(); };
    renderRows();
    host.onclick = (event) => {
      if (event.target.closest('#adminHistoryMore')) {
        const nextIndex = visibleThreadCount;
        visibleThreadCount += historyPageSize;
        renderRows(nextIndex);
        return;
      }
      const trigger = event.target.closest('[data-history-thread-id]');
      if (!trigger) return;
      dialog.dataset.threadId = trigger.dataset.historyThreadId;
      document.getElementById('adminHistoryDialogNotice').hidden = true;
      renderDialog(threadRows.find((row) => row.threadId === dialog.dataset.threadId));
      dialog.onclose = () => (document.getElementById(trigger.id) || document.getElementById('refreshHistory'))?.focus({ preventScroll: true });
      dialog.showModal();
    };
    if (dialog.open) renderDialog(threadRows.find((row) => row.threadId === dialog.dataset.threadId));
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
      <section class="admin-sheet" aria-labelledby="admin-logging-heading">
        <header class="admin-section-heading"><h2 id="admin-logging-heading">기록 수준과 보관 용량</h2></header>
        <div class="admin-sheet-body">
          ${settingRow('adminLogLevel', '로그 상세 수준', `
            <select id="adminLogLevel" aria-describedby="adminLogLevelHint">
              <option value="OFF">기록 안 함 · OFF</option>
              <option value="ERROR">오류만 · ERROR</option>
              <option value="INFO">일반 운영 · INFO</option>
              <option value="DEBUG">상세 진단 · DEBUG</option>
            </select>`, '상세 진단을 선택하면 로그 파일이 빠르게 커질 수 있습니다.')}
          ${numberSetting('adminLogRotateMaxBytes', '파일 하나의 최대 크기',
            '이 크기를 넘으면 새 로그 파일에 기록합니다.', { min: 1, value: 20, unit: 'MB' })}
          ${numberSetting('adminLogRotateMaxFiles', '보관할 로그 파일 수',
            '로그를 교체한 뒤 보관할 파일 개수입니다.', { min: 1, value: 5, unit: '개' })}
        </div>
      </section>
    `;
  }

  function recordsPageHtml() {
    return `
      <div class="admin-page-panel" data-admin-page-panel="operations" hidden>
        <section class="admin-sheet admin-sheet-end" aria-labelledby="admin-history-heading">
          <header class="admin-section-heading">
            <h2 id="admin-history-heading">저장된 대화</h2>
            <div class="admin-list-tools">
              ${sectionLink('operations/logs', '로그 설정')}
              <input id="adminHistoryFilter" type="search" aria-label="저장된 대화 필터" placeholder="대화 찾기" hidden />
              <button type="button" id="refreshHistory" class="secondary" aria-label="저장된 대화 새로고침">새로고침</button>
            </div>
          </header>
          <div class="admin-sheet-body">
            <div id="historyReview"><p class="empty-note">대화 기록을 불러오는 중입니다.</p></div>
            <pre id="historySummary" class="hidden"></pre>
          </div>
          <dialog id="adminHistoryDialog" class="admin-resource-dialog" aria-labelledby="adminHistoryDialogTitle">
            <header class="admin-dialog-heading"><h2 id="adminHistoryDialogTitle">저장된 대화</h2><form method="dialog"><button class="secondary" autofocus>닫기</button></form></header>
            <p id="adminHistoryDialogNotice" class="notice danger" role="alert" hidden></p>
            <div id="adminHistoryDialogBody" class="admin-dialog-body"></div>
          </dialog>
        </section>
      </div>
      <div class="admin-page-panel" data-admin-page-panel="operations/logs" hidden>
        ${recordsLoggingHtml()}
      </div>
    `;
  }

  return {
    html: recordsPageHtml,
    renderHistoryReview: renderRecordsHistoryReview,
    selectHistoryReviewThread: selectRecordsHistoryReviewThread
  };
}

module.exports = { createAdminRecordsPage };
