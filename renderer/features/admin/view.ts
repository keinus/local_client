const { setNotice } = require('../../shared/dom');
const { esc, escAttr } = require('../../shared/format');
const { replaceAdminHtml } = require('./interaction');

const PAGE_SOURCES = {
  settings: ['ai-connection', 'retrieval'],
  'settings/model': ['ai-connection'],
  'settings/search': ['retrieval'],
  'settings/agent': ['agent-runtime'],
  tools: ['skills', 'mcp'],
  'tools/json': ['mcp'],
  operations: ['operations'],
  'operations/maintenance': ['operations'],
  'operations/logs': ['records']
};

function createAdminView({ state, navigation, pages, draftState, settingsSearch, jobsView, savedMcpJson, validateAdminMcpJson }) {
  const byKey = new Map(pages.map(page => [page.key, page]));
  const { adminPageTitle, primaryAdminPage } = navigation;
  let noticeTimer;

  function commandBarHtml() {
    return `<header class="admin-command-bar">
      <span class="admin-command-bar-label">관리 설정</span>
      <nav class="admin-primary-nav" aria-label="관리 설정 메뉴">${navigation.adminNavigationHtml(state.adminSection)}</nav>
      <div class="admin-top-actions">
        <button type="button" class="secondary admin-find-button" id="adminOpenSearch" aria-haspopup="dialog" aria-label="설정 검색">
          <span class="admin-search-glyph" aria-hidden="true">⌕</span><span>설정 검색</span><kbd>/</kbd>
        </button>
        <button type="button" class="secondary admin-icon-button" id="loadConfigBtn" title="저장된 설정 다시 읽기" aria-label="저장된 설정 다시 읽기">↻</button>
        <button type="button" class="secondary admin-icon-button" data-theme-toggle title="테마 전환" aria-label="테마 전환">◐</button>
      </div>
    </header>`;
  }

  function dialogHead(titleId, title) {
    return `<header class="admin-dialog-head"><h2 id="${titleId}">${title}</h2><button type="button" class="secondary admin-icon-button" data-admin-close-dialog aria-label="닫기">×</button></header>`;
  }

  function mountAdminView() {
    const admin = document.getElementById('view-admin');
    if (!admin) return;
    admin.innerHTML = `<div class="admin-shell admin-control-deck">
      ${commandBarHtml()}
      <main class="admin-page-host" aria-labelledby="adminPageTitle">
        <header class="admin-page-heading">
          <button type="button" id="adminBack" class="admin-back-link" hidden></button>
          <h1 id="adminPageTitle" tabindex="-1"></h1>
          <span id="adminNotice" class="notice neutral" role="status" aria-live="polite" hidden></span>
        </header>
        ${pages.map(page => page.html()).join('')}
      </main>
      <footer class="admin-draftbar" id="adminDraftbar" aria-label="설정 변경 작업" hidden>
        <button type="button" id="adminDirtyCount" class="admin-dirty-count" aria-live="polite" aria-haspopup="dialog"></button>
        <div class="admin-command-actions">
          <button type="button" class="secondary" id="resetConfigDraftBtn">되돌리기</button>
          <button type="button" id="saveConfigBtn">변경 저장</button>
        </div>
      </footer>
      <dialog class="admin-search-dialog" id="adminSearchDialog" aria-labelledby="adminSearchTitle">
        ${dialogHead('adminSearchTitle', '설정 검색')}
        <label class="admin-search-field"><span class="sr-only">검색어</span><input id="adminSettingsSearch" type="search" placeholder="설정 이름 또는 기능 검색" autocomplete="off" aria-controls="adminSettingsSearchResults" /></label>
        <label class="admin-modified-filter"><input type="checkbox" id="adminModifiedOnly" /> 변경된 항목만</label>
        <div id="adminSettingsSearchResults" class="admin-search-results" role="region" aria-label="검색 결과"></div>
      </dialog>
      <dialog class="admin-review-dialog" id="adminReviewDialog" aria-labelledby="adminReviewTitle">
        ${dialogHead('adminReviewTitle', '변경 내용 확인')}
        <p id="adminReviewNotice" class="notice" role="status" hidden></p>
        <div id="adminReviewList"></div>
        <div class="admin-dialog-actions"><button type="button" class="secondary" data-admin-close-dialog>계속 편집</button><button type="button" id="adminReviewSave">변경 저장</button></div>
      </dialog>
    </div>`;
    renderAdminUi();
  }

  function mcpSummary(text) {
    try {
      const mcp = JSON.parse(text);
      if (!mcp || typeof mcp !== 'object' || Array.isArray(mcp)) return '';
      return `서버 ${Array.isArray(mcp.servers) ? mcp.servers.length : 0}개 · ${mcp.enabled ? '사용' : '꺼짐'}`;
    } catch {
      return '';
    }
  }

  function getDraftChanges() {
    const changes = draftState.changes();
    if (state.adminMcpJsonDirty) {
      const error = validateAdminMcpJson(state.adminAgenticMcpJsonDraft);
      changes.push({
        id: 'adminAgenticMcpJson', modelId: '', before: mcpSummary(savedMcpJson()),
        after: error ? '형식 오류' : mcpSummary(state.adminAgenticMcpJsonDraft), error
      });
    }
    return changes;
  }

  function renderSearchResults() {
    const dialog = document.getElementById('adminSearchDialog');
    if (!dialog?.open) return;
    const query = String(state.adminSettingsQuery || '');
    const input = document.getElementById('adminSettingsSearch');
    if (input.value !== query) input.value = query;
    const modifiedOnly = state.adminSettingsModifiedOnly === true;
    document.getElementById('adminModifiedOnly').checked = modifiedOnly;
    const changes = getDraftChanges();
    const matches = settingsSearch.finderResults(query, { dirtyKeys: changes.map(row => row.id), modifiedOnly });
    const shortcutsOnly = !query.trim() && !modifiedOnly;
    const groups = shortcutsOnly ? [['', matches]] : Object.entries(settingsSearch.groupAdminSearchResults(matches));
    const html = groups.map(([page, rows]) => `<section class="admin-search-result-group">
      <h3>${shortcutsOnly ? '설정 화면 바로가기' : esc(adminPageTitle(page))}</h3>
      ${rows.flatMap(row => {
        const matching = modifiedOnly ? changes.filter(change => change.id === row.id) : [];
        const models = matching.length ? matching.map(change => change.modelId) : [''];
        return models.map(model => `<button type="button" data-admin-search-result="${escAttr(row.id)}" data-admin-search-page="${escAttr(row.page)}" data-admin-change-model="${escAttr(model)}"><span>${esc(row.label)}</span><small>${esc(model)} <span aria-hidden="true">›</span></small></button>`);
      }).join('')}
    </section>`).join('');
    replaceAdminHtml(document.getElementById('adminSettingsSearchResults'), html || `<p class="admin-search-empty">${modifiedOnly && !changes.length ? '저장할 변경사항이 없습니다.' : '일치하는 항목이 없습니다.'}</p>`);
  }

  function displayValue(id, value) {
    if (typeof value === 'boolean') return value ? '사용' : '꺼짐';
    if (value == null || value === '') return '자동';
    const options = document.getElementById(id)?.options;
    const option = options && Array.from(options).find(row => row.value === String(value));
    return option?.textContent || String(value);
  }

  function renderReview(changes = getDraftChanges()) {
    const dialog = document.getElementById('adminReviewDialog');
    if (!dialog?.open) return;
    const html = changes.map(change => {
      const field = settingsSearch.adminSettingById(change.id);
      if (!field) return '';
      const description = [adminPageTitle(field.page), change.modelId].filter(Boolean).join(' · ');
      return `<div class="admin-change-row">
        <div><small>${esc(description)}</small><strong>${esc(field.label)}</strong></div>
        <div class="admin-change-values"><del>${esc(displayValue(change.id, change.before))}</del><span aria-hidden="true"> → </span><ins>${esc(displayValue(change.id, change.after))}</ins>
          ${change.id === 'adminAgenticMcpJson' ? '<small>세부 값은 JSON 편집에서 확인</small>' : ''}
          ${change.error ? `<small class="admin-field-error">${esc(change.error)}</small>` : ''}</div>
        <button type="button" class="secondary" data-admin-change-id="${escAttr(change.id)}" data-admin-change-model="${escAttr(change.modelId)}" data-admin-search-page="${escAttr(field.page)}" aria-label="${escAttr(field.label)} 편집">편집</button>
      </div>`;
    }).join('');
    replaceAdminHtml(document.getElementById('adminReviewList'), html);
    const save = document.getElementById('adminReviewSave');
    save.disabled = state.adminConfigSaving === true || !changes.length;
  }

  function renderAdminDraftState() {
    const changes = getDraftChanges();
    const jsonError = changes.find(change => change.id === 'adminAgenticMcpJson')?.error || '';
    const jsonNotice = document.getElementById('adminMcpJsonError');
    if (jsonNotice) { jsonNotice.textContent = jsonError; jsonNotice.hidden = !jsonError; }
    document.getElementById('adminAgenticMcpJson')?.setAttribute('aria-invalid', String(Boolean(jsonError)));
    const model = document.getElementById('adminEditModel')?.value;
    document.querySelectorAll('[data-admin-setting-id]').forEach(row => {
      const id = row.dataset.adminSettingId;
      const dirty = id === 'adminAgenticMcpJson' ? Boolean(state.adminMcpJsonDirty) : draftState.isDirty(id, model);
      row.classList.toggle('admin-setting-dirty', dirty);
      row.classList.toggle('admin-setting-highlight', id === state.adminSettingsHighlightId);
      if (dirty) row.setAttribute('data-admin-dirty', 'true');
      else row.removeAttribute('data-admin-dirty');
      row.hidden = row.dataset.generationUnsupported === 'true';
    });
    const count = changes.length;
    const reload = document.getElementById('loadConfigBtn');
    const busy = state.adminConfigSaving === true || reload?.getAttribute('aria-busy') === 'true';
    const footer = document.getElementById('adminDraftbar');
    if (footer) footer.hidden = count === 0;
    const label = document.getElementById('adminDirtyCount');
    if (label) label.textContent = `변경 ${count}개 · 검토`;
    const save = document.getElementById('saveConfigBtn');
    if (save) { save.textContent = state.adminConfigSaving ? '저장 중…' : '변경 저장'; save.disabled = !count || busy; }
    const reset = document.getElementById('resetConfigDraftBtn');
    if (reset) reset.disabled = !count || busy;
    if (reload) reload.disabled = busy;
    const host = document.querySelector('.admin-page-host');
    if (host) { host.inert = busy; host.setAttribute('aria-busy', String(busy)); }
    renderReview(changes);
    renderSearchResults();
  }

  function renderAdminOverview() {
    for (const key of PAGE_SOURCES[state.adminSection] || []) byKey.get(key)?.render?.();
  }

  function renderAdminUi() {
    const route = navigation.normalizeAdminPage(state.adminSection);
    state.adminSection = route;
    const primary = primaryAdminPage(route);
    document.querySelectorAll('[data-admin-page]').forEach(button => {
      const active = button.dataset.adminPage === primary;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-admin-page-panel]').forEach(panel => {
      const active = panel.dataset.adminPagePanel === route;
      if (!active && !panel.hidden) {
        panel.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
      }
      panel.hidden = !active;
      panel.classList.toggle('hidden', !active);
    });
    document.getElementById('view-admin')?.setAttribute('data-admin-active-page', route);
    const title = document.getElementById('adminPageTitle');
    if (title) title.textContent = adminPageTitle(route);
    const back = document.getElementById('adminBack');
    if (back) { back.hidden = route === primary; back.textContent = adminPageTitle(primary); }
    const tokenInput = document.getElementById('upstreamToken');
    if (tokenInput) tokenInput.type = state.adminTokenVisible ? 'text' : 'password';
    const tokenToggle = document.getElementById('toggleUpstreamTokenVisibility');
    if (tokenToggle) {
      tokenToggle.textContent = state.adminTokenVisible ? '숨기기' : '보기';
      tokenToggle.setAttribute('aria-pressed', String(state.adminTokenVisible));
    }
    renderAdminOverview();
    renderAdminDraftState();
  }

  function showAdminNotice(text, tone = 'neutral') {
    clearTimeout(noticeTimer);
    const activeDialog = document.querySelector('#adminTokenDialog[open] #adminTokenDialogNotice, #adminReviewDialog[open] #adminReviewNotice, #adminSkillDialog[open] #adminSkillsActionNotice');
    for (const id of ['adminNotice', activeDialog?.id].filter(Boolean)) {
      setNotice(id, text, tone);
      const notice = document.getElementById(id);
      if (notice) notice.hidden = !text;
    }
    if (text && tone === 'good') {
      noticeTimer = setTimeout(() => {
        const notice = document.getElementById('adminNotice');
        if (notice?.textContent === text) notice.hidden = true;
      }, 5000);
    }
  }

  return {
    mount: mountAdminView,
    render: renderAdminUi,
    renderAdminUi, renderSearchResults, renderReview, getDraftChanges,
    renderDraftSummary: renderAdminDraftState,
    renderAdminOverview,
    renderAdminModelCatalog: () => byKey.get('ai-connection')?.renderModelCatalog?.(),
    renderTokenMeta: () => byKey.get('ai-connection')?.renderTokenMeta?.(),
    selectHistoryReviewThread: options => byKey.get('records')?.selectHistoryReviewThread?.(options) || 'default',
    renderAdminHistoryReview: (messages, groups, meta) => byKey.get('records')?.renderHistoryReview?.(messages, groups, meta),
    showAdminNotice,
    renderOpsSummary: jobsView.renderOpsSummary,
    renderAdminVectorStatus: jobsView.renderAdminVectorStatus
  };
}

module.exports = { createAdminView };
